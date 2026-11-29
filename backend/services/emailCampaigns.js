const { createHmac, randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const EmailCampaign = require('../models/EmailCampaign');
const EmailActivity = require('../models/EmailActivity');
const MarketingOptOut = require('../models/MarketingOptOut');
const Customer = require('../models/Customer');
const Newsletter = require('../models/Newsletter');
const SystemState = require('../models/SystemState');
const PromoCode = require('../models/PromoCode');
const Product = require('../models/Product');
const Redemption = require('../models/PromoCodeRedemption');
const { validateDiscount } = require('./discounts');

const KEY = 'marketing-campaign';
const LIMIT = 2000;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const liveCustomer = { marketingConsent: true, emailVerified: true, gdprDeletedAt: null };
const normalize = address => String(address || '').trim().toLowerCase();
// A private database key keeps imported fingerprints stable across app deploys
// and authentication-secret rotations.
let keyPromise;
function audienceKey() {
  if (!keyPromise) {
    const filter = { key: 'email-campaign-audience-key' };
    keyPromise = SystemState.findOneAndUpdate(filter,
      { $setOnInsert: { value: randomBytes(32).toString('hex') } },
      { upsert: true, returnDocument: 'after' },
    ).select('value').lean().catch(err => {
      if (err.code === 11000) return SystemState.findOne(filter).select('value').lean();
      throw err;
    }).then(row => {
      if (!row?.value || !/^[0-9a-f]{64}$/.test(row.value)) throw new Error('Campaign audience key is unavailable.');
      return row.value;
    }).catch(err => { keyPromise = undefined; throw err; });
  }
  return keyPromise;
}

function digest(address, key) {
  return createHmac('sha256', key).update('email-campaign:' + normalize(address)).digest('hex');
}

function isCampaignEmail(email) {
  return typeof email === 'string' && email.length <= 254 && EMAIL.test(email);
}

async function parseAudience(input) {
  if (typeof input !== 'string' || input.length > 70000) return null;
  const cells = input.split(/[\s,;]+/).map(value => normalize(value.replace(/^"|"$/g, ''))).filter(Boolean);
  if (cells.length > LIMIT) return null;
  const emails = cells.filter(isCampaignEmail);
  const distinct = [...new Set(emails)];
  const secret = distinct.length ? await audienceKey() : null;
  return { hashes: distinct.map(email => digest(email, secret)), duplicates: emails.length - distinct.length, ignored: cells.length - emails.length };
}

const featuredProductFilter = { status: 'active', slug: { $ne: '' }, totalStock: { $gt: 0 } };

async function featuredProducts(ids = [], presentation) {
  if (!ids.length) return [];
  const rows = await Product.find({ ...featuredProductFilter, _id: { $in: ids } })
    .select('name slug images image').lean();
  const byId = new Map(rows.map(row => [String(row._id), row]));
  return ids.flatMap(id => {
    const row = byId.get(String(id));
    if (!row?.slug || !row.name) return [];
    const detail = presentation === 'christmas' && row.slug.includes('pillowcase')
      ? row.images?.find(item => item.slot === 'detail') : null;
    const image = detail || row.images?.find(item => item.isPrimary) || row.images?.[0];
    return [{ name: row.name, slug: row.slug, image: image?.url || row.image, alt: image?.alt || row.name }];
  });
}

async function getOffer(code) {
  if (!code) return null;
  const promo = await PromoCode.findOne({ code }).lean();
  if (!promo || promo.targetCustomerId || (promo.appliesTo && promo.appliesTo !== 'all') || promo.type !== 'percentage'
    || !(promo.value > 0 && promo.value <= 100)) return null;
  const check = await validateDiscount(code, Math.max(100, promo.minOrderValue || 0));
  return check.valid ? promo : null;
}

async function eligibleAudience(campaign, offer = null) {
  if (!campaign.audience.length) return [];
  const target = new Set(campaign.audience);
  const secret = await audienceKey();
  const [blocked, accounts, newsletters] = await Promise.all([
    MarketingOptOut.find({ _id: { $in: campaign.audience } }).select('_id').lean(),
    Customer.find(liveCustomer).select('email').lean(),
    Newsletter.find({ isUnsubscribed: false, source: { $ne: 'audit' } }).select('email').lean(),
  ]);
  for (const entry of blocked) target.delete(entry._id);
  const candidates = [...new Set([...accounts, ...newsletters].map(r => normalize(r.email)))]
    .filter(email => EMAIL.test(email) && target.has(digest(email, secret)));
  if (!candidates.length) return [];
  const [unsubscribed, deleted, redeemed] = await Promise.all([
    Newsletter.distinct('email', { email: { $in: candidates }, isUnsubscribed: true }),
    Customer.distinct('email', { email: { $in: candidates }, gdprDeletedAt: { $ne: null } }),
    offer && (offer.redemptionType === 'single_use_per_customer' || (!offer.redemptionType && offer.maxUsesPerCustomer === 1))
      ? Redemption.distinct('customerEmail', { promoCodeId: offer._id, customerEmail: { $in: candidates } }) : [],
  ]);
  const excluded = new Set([...unsubscribed, ...deleted, ...redeemed]);
  return candidates.filter(email => !excluded.has(email));
}

async function stillEligible(email) {
  if (!email) return false;
  const [blocked, account, subscribed, unsubscribed, deleted] = await Promise.all([
    MarketingOptOut.exists({ _id: digest(email, await audienceKey()) }),
    Customer.exists({ email, ...liveCustomer }),
    Newsletter.exists({ email, isUnsubscribed: false, source: { $ne: 'audit' } }),
    Newsletter.exists({ email, isUnsubscribed: true }),
    Customer.exists({ email, gdprDeletedAt: { $ne: null } }),
  ]);
  return Boolean((account || subscribed) && !blocked && !unsubscribed && !deleted);
}

async function queueCampaign(campaign, recipients, offer) {
  const secret = await audienceKey();
  const session = await mongoose.startSession();
  let queued = false;
  try {
    await session.withTransaction(async () => {
      const changed = await EmailCampaign.updateOne(
        { _id: campaign._id, status: 'draft', updatedAt: campaign.updatedAt }, { $set: { status: 'queued', promoValue: offer?.value ?? null } }, { session },
      );
      queued = Boolean(changed.modifiedCount);
      if (!queued) return;
      const now = new Date();
      await EmailActivity.insertMany(recipients.map(recipient => ({
        campaignId: campaign._id, recipient, recipientDigest: digest(recipient, secret),
        key: KEY, process: 'Campaigns', subject: campaign.subject, status: 'scheduled', occurredAt: now, dueAt: now,
      })), { session });
    });
    return queued;
  } finally {
    await session.endSession();
  }
}

async function suppressCampaignEmail(address, knownDigest) {
  const email = normalize(address);
  if (!email && !knownDigest) return;
  const hash = knownDigest || digest(email, await audienceKey());
  const filter = { $or: [{ audience: hash }, { _id: { $in: await EmailActivity.distinct('campaignId', { recipientDigest: hash }) } }] };
  const campaigns = await EmailCampaign.find(filter).select('name').lean();
  // Suppression comes first, so the send worker can stop even if cleanup needs a retry.
  await MarketingOptOut.updateOne({ _id: hash }, {
    $setOnInsert: { at: new Date() },
    ...(campaigns.length ? { $addToSet: { campaigns: { $each: campaigns.map(row => row.name) } } } : {}),
  }, { upsert: true });
  await Promise.all([
    EmailCampaign.updateMany({ audience: hash }, { $pull: { audience: hash } }),
    EmailActivity.updateMany({ recipientDigest: hash, status: 'scheduled' }, {
      $set: { status: 'cancelled', failure: 'marketing_opt_out', occurredAt: new Date() },
      $unset: { recipient: 1, leaseUntil: 1 },
    }),
    ...(email ? [
      Customer.updateMany({ email }, { $set: { marketingConsent: false } }),
      Newsletter.updateMany({ email }, { $set: { isUnsubscribed: true } }),
    ] : []),
  ]);
}

module.exports = { KEY, LIMIT, digest, audienceKey, isCampaignEmail, parseAudience, getOffer, eligibleAudience, stillEligible, queueCampaign, suppressCampaignEmail, featuredProductFilter, featuredProducts };
