const express = require('express');
const { randomUUID } = require('node:crypto');
const { requireAuth } = require('../middleware/auth');
const { emailBlastLimit, emailTestLimit } = require('../middleware/rateLimiters');
const EmailCampaign = require('../models/EmailCampaign');
const EmailActivity = require('../models/EmailActivity');
const MarketingOptOut = require('../models/MarketingOptOut');
const Product = require('../models/Product');
const { buildCampaignEmail } = require('../services/email');
const { deliver, trackEmailAttempt } = require('../services/emailDelivery');
const { KEY, LIMIT, isCampaignEmail, parseAudience, getOffer, eligibleAudience, queueCampaign, featuredProducts, featuredProductFilter } = require('../services/emailCampaigns');

const router = express.Router();
router.use(requireAuth);
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

function draftFields(value) {
  const { name, subject, body, promoCode = '', presentation = 'standard', featuredProductIds = [] } = value || {};
  const fields = { name, subject, body, promoCode };
  const limits = { name: 80, subject: 180, body: 10000, promoCode: 40 };
  if (Object.entries(fields).some(([key, item]) => typeof item !== 'string' || item.length > limits[key]
    || (key !== 'promoCode' && !item.trim()))) return null;
  if (/[\r\n]/.test(subject) || !/^[A-Za-z0-9_-]*$/.test(promoCode.trim())) return null;
  if (!['standard', 'christmas'].includes(presentation) || !Array.isArray(featuredProductIds) || featuredProductIds.length > 3
    || featuredProductIds.some(id => typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id))
    || new Set(featuredProductIds).size !== featuredProductIds.length) return null;
  return { name: name.trim(), subject: subject.trim(), body: body.trim(), promoCode: promoCode.trim().toUpperCase(), presentation, featuredProductIds };
}

router.param('id', (req, res, next, id) => /^[a-f0-9]{24}$/i.test(id) ? next() : res.sendStatus(404));

router.get('/', async (_req, res) => {
  const [campaigns, notices, unread, products] = await Promise.all([
    EmailCampaign.find().sort({ createdAt: -1 }).limit(60).select('name status').lean(),
    MarketingOptOut.find({ 'campaigns.0': { $exists: true } }).sort({ at: -1 }).limit(20).select('at campaigns readAt').lean(),
    MarketingOptOut.countDocuments({ 'campaigns.0': { $exists: true }, readAt: null }),
    Product.find(featuredProductFilter).sort({ name: 1 }).limit(250).select('name').lean(),
  ]);
  res.json({ campaigns, notices, unread, products, configured: Boolean(process.env.RESEND_API_KEY) });
});

router.post('/notices/read', async (_req, res) => {
  await MarketingOptOut.updateMany({ 'campaigns.0': { $exists: true }, readAt: null }, { $set: { readAt: new Date() } });
  res.sendStatus(204);
});

router.post('/', async (req, res) => {
  const fields = draftFields(req.body);
  if (!fields) return res.status(400).json({ error: 'Enter a campaign name, subject and message.' });
  const campaign = await EmailCampaign.create({ ...fields, campaignKey: randomUUID() });
  res.status(201).json({ id: campaign.id });
});

router.get('/:id', async (req, res) => {
  const item = await EmailCampaign.findById(req.params.id).lean();
  if (!item) return res.sendStatus(404);
  const { audience, ...draft } = item;
  const counts = { scheduled: 0, sent: 0, failed: 0, cancelled: 0 };
  const [offer, stats, products] = await Promise.all([
    getOffer(draft.promoCode),
    EmailActivity.aggregate([{ $match: { campaignId: item._id } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    featuredProducts(draft.featuredProductIds, draft.presentation),
  ]);
  for (const stat of stats) counts[stat._id] = stat.count;
  const eligible = draft.status === 'draft' ? (await eligibleAudience(item, offer)).length : 0;
  const preview = buildCampaignEmail(draft, { offer, products }).html.replace(/\bhref=(["'])[^"']*\1/gi, 'href="#"');
  res.json({ ...draft, counts, eligible, audienceCount: audience.length, offerValid: !draft.promoCode || Boolean(offer), offerPercent: offer?.value, preview });
});

router.put('/:id', async (req, res) => {
  const fields = draftFields(req.body);
  if (!fields) return res.status(400).json({ error: 'Enter a campaign name, subject and message.' });
  const changed = await EmailCampaign.updateOne({ _id: req.params.id, status: 'draft' }, { $set: fields });
  if (!changed.matchedCount) return res.status(409).json({ error: 'This campaign is no longer a draft.' });
  res.sendStatus(204);
});

router.post('/:id/audience', async (req, res) => {
  const parsed = await parseAudience(req.body?.addresses);
  if (!parsed?.hashes.length) return res.status(400).json({ error: 'Paste valid email addresses, up to ' + LIMIT + ' per import.' });
  const suppressed = new Set(await MarketingOptOut.distinct('_id', { _id: { $in: parsed.hashes } }));
  const hashes = parsed.hashes.filter(hash => !suppressed.has(hash));
  const changed = await EmailCampaign.findOneAndUpdate({
    _id: req.params.id, status: 'draft',
    $expr: { $lte: [{ $size: { $setUnion: ['$audience', hashes] } }, LIMIT] },
  }, { $addToSet: { audience: { $each: hashes } } }, { returnDocument: 'after' }).select('audience').lean();
  if (!changed) return res.status(409).json({ error: 'The campaign is locked or its audience limit would be exceeded.' });
  res.json({ total: changed.audience.length, ignored: parsed.ignored, duplicates: parsed.duplicates, suppressed: suppressed.size });
});

router.post('/:id/test', emailTestLimit, async (req, res) => {
  if (!process.env.RESEND_API_KEY) return res.status(503).json({ error: 'Email sending is currently unavailable.' });
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  if (!isCampaignEmail(email)) return res.status(400).json({ error: 'Enter one valid email address.' });
  const campaign = await EmailCampaign.findOne({ _id: req.params.id, status: 'draft' })
    .select('campaignKey subject body promoCode presentation featuredProductIds').lean();
  if (!campaign) return res.status(409).json({ error: 'Only a saved draft can be sent as a test.' });
  const [offer, products] = await Promise.all([
    getOffer(campaign.promoCode),
    featuredProducts(campaign.featuredProductIds, campaign.presentation),
  ]);
  if (campaign.promoCode && !offer) return res.status(409).json({ error: 'The discount code is unavailable.' });
  try {
    const message = buildCampaignEmail(campaign, { to: email, offer, products, test: true });
    await trackEmailAttempt({ key: 'campaign-test', process: 'Campaign test', recipient: email, subject: message.subject }, () => deliver(message));
    res.sendStatus(204);
  } catch (error) {
    req.log?.warn({ code: error.code || error.name }, 'campaign test email failed');
    res.status(502).json({ error: 'The email provider could not accept the test. Check the address and try again.' });
  }
});

router.post('/:id/launch', emailBlastLimit, async (req, res) => {
  if (!process.env.RESEND_API_KEY) return res.status(503).json({ error: 'Email sending is currently unavailable.' });
  const campaign = await EmailCampaign.findOne({ _id: req.params.id, status: 'draft' }).lean();
  if (!campaign) return res.status(409).json({ error: 'Only a draft can be launched.' });
  const offer = await getOffer(campaign.promoCode);
  if (campaign.promoCode && !offer) return res.status(409).json({ error: 'The discount code is unavailable.' });
  const recipients = await eligibleAudience(campaign, offer);
  if (!recipients.length || req.body?.confirmedCount !== recipients.length || req.body?.confirmedOffer !== (offer?.value ?? null)) {
    return res.status(409).json({ error: 'The eligible audience changed. Refresh the draft and review the current count.' });
  }
  if (!(await queueCampaign(campaign, recipients, offer))) return res.status(409).json({ error: 'The campaign changed. Refresh the draft.' });
  res.status(202).json({ queued: recipients.length });
});

router.post('/:id/state', async (req, res) => {
  const next = req.body?.status;
  if (!['paused', 'queued'].includes(next)) return res.sendStatus(400);
  const changed = await EmailCampaign.updateOne({ _id: req.params.id, status: { $in: ['queued', 'paused'] } }, { $set: { status: next } });
  if (!changed.matchedCount) return res.sendStatus(409);
  res.sendStatus(204);
});

module.exports = router;
