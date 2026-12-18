const express = require('express');
const { randomUUID } = require('node:crypto');
const { requireAuth } = require('../middleware/auth');
const { emailBlastLimit } = require('../middleware/rateLimiters');
const { recordAudit } = require('../services/auditLog');
const EmailTemplate = require('../models/EmailTemplate');
const EmailActivity = require('../models/EmailActivity');
const { catalog, followUps } = require('../services/emailCatalog');
const { getBuiltInPreview, buildCustomEmail } = require('../services/email');
const { sendTracked } = require('../services/emailDelivery');

const router = express.Router();
const PAGE_SIZE = 25;
const DAY = 86400_000;

router.use(requireAuth);
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

function builtIn(key) {
  return Object.hasOwn(catalog, key) ? catalog[key] : null;
}

function dateFilter(value) {
  if (value === 'all') return {};
  const days = ['7', '30', '90'].includes(value) ? Number(value) : 30;
  return { occurredAt: { $gte: new Date(Date.now() - days * DAY) } };
}

function textField(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) return null;
  return value.trim();
}

function customFields(body) {
  const { name, process, subject, body: content, trigger, delayHours } = body || {};
  const fields = {
    name: textField(name, 80),
    process: textField(process, 80),
    subject: textField(subject, 180),
    body: textField(content, 10000),
  };
  if (Object.values(fields).some(value => value === null) || /[\r\n]/.test(fields.subject)) return null;
  if (trigger !== '' && !followUps.has(trigger)) return null;
  if (!Number.isInteger(delayHours) || delayHours < 0 || delayHours > 720) return null;
  return { ...fields, trigger, delayHours: trigger ? delayHours : 0 };
}

router.get('/', async (req, res) => {
  const [settings, activity] = await Promise.all([
    EmailTemplate.find().select('-__v').lean(),
    EmailActivity.aggregate([
      { $match: { $or: [{ status: 'scheduled' }, { ...dateFilter(req.query.days), status: { $in: ['sent', 'failed'] } }] } },
      { $group: { _id: { key: '$key', status: '$status' }, count: { $sum: 1 } } },
    ]),
  ]);
  const byKey = new Map(settings.map(value => [value.key, value]));
  const counts = new Map();
  for (const { _id, count } of activity) {
    const value = counts.get(_id.key) || { sent: 0, failed: 0, scheduled: 0 };
    value[_id.status] = count;
    counts.set(_id.key, value);
  }
  const templates = [
    ...Object.entries(catalog).map(([key, value]) => {
      const stored = byKey.get(key);
      return { key, kind: 'built-in', enabled: stored?.enabled ?? true, ...value, process: stored?.process || value.process };
    }),
    ...settings.filter(value => value.kind === 'custom').map(({ key, kind, name, process, enabled, wasEnabled, subject, body, trigger, delayHours }) =>
      ({ key, kind, name, process, enabled, wasEnabled, subject, body, trigger, delayHours })),
  ].map(template => ({ ...template, counts: counts.get(template.key) || { sent: 0, failed: 0, scheduled: 0 } }));
  const campaignUnread = await require('../models/MarketingOptOut').countDocuments({ 'campaigns.0': { $exists: true }, readAt: null });
  res.json({ templates, campaignCounts: counts.get('marketing-campaign'), campaignUnread, configured: Boolean(process.env.RESEND_API_KEY) });
});

router.get('/activity', async (req, res) => {
  const { key, status, recipient } = req.query;
  const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
  const filter = status === 'scheduled' ? {} : dateFilter(req.query.days);
  if (typeof key === 'string' && /^[a-z0-9-]{1,70}$/.test(key)) filter.key = key;
  if (['sent', 'failed', 'scheduled', 'cancelled'].includes(status)) filter.status = status;
  if (typeof recipient === 'string' && recipient.trim() && recipient.length <= 254) filter.recipient = recipient.trim().toLowerCase();
  if (req.query.excludeReplies === '1') filter.key = { $ne: 'inbox-reply' };
  const [activity, total] = await Promise.all([
    EmailActivity.find(filter).select('key process recipient subject status occurredAt dueAt providerId failure')
      .sort(status === 'scheduled' ? { dueAt: 1, _id: 1 } : { occurredAt: -1, _id: -1 })
      .skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
    EmailActivity.countDocuments(filter),
  ]);
  res.json({ activity, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
});

router.get('/:key/preview', async (req, res) => {
  const { key } = req.params;
  const template = builtIn(key) ? null : await EmailTemplate.findOne({ key, kind: 'custom' }).lean();
  const message = template ? buildCustomEmail(template) : builtIn(key) && getBuiltInPreview(key, { shopping: req.query.variant === 'opted-in' });
  if (!message) return res.status(404).json({ error: 'Email template not found.' });
  const html = message.html?.replace(/\bhref=(["'])[^"']*\1/gi, 'href="#"');
  res.json({ subject: message.subject, html, text: message.text });
});

router.post('/', async (req, res) => {
  const fields = customFields(req.body);
  if (!fields) return res.status(400).json({ error: 'Enter a name, process, subject and message, with a valid trigger and delay.' });
  const template = await EmailTemplate.create({ key: 'custom-' + randomUUID(), kind: 'custom', enabled: false, ...fields });
  recordAudit(req, 'email.create', { targetType: 'EmailTemplate', targetId: template.key });
  res.status(201).json({ key: template.key });
});

router.put('/:key', async (req, res) => {
  const { key } = req.params;
  const fields = customFields(req.body);
  if (!fields) return res.status(400).json({ error: 'Enter a name, process, subject and message, with a valid trigger and delay.' });
  const result = await EmailTemplate.updateOne({ key, kind: 'custom' }, { $set: fields }, { runValidators: true });
  if (!result.matchedCount) return res.status(404).json({ error: 'Email template not found.' });
  recordAudit(req, 'email.edit', { targetType: 'EmailTemplate', targetId: key });
  res.json({ key });
});

router.patch('/:key', async (req, res) => {
  const { key } = req.params;
  const { enabled, process } = req.body || {};
  const entry = builtIn(key);
  const updates = {};
  if (typeof enabled === 'boolean') updates.enabled = enabled;
  if (!entry && enabled === true) updates.wasEnabled = true;
  if (entry && textField(process, 80)) updates.process = process.trim();
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Choose a valid email status or process.' });
  const defaults = { key, kind: 'built-in' };
  if (!Object.hasOwn(updates, 'process')) defaults.process = entry?.process;
  if (!Object.hasOwn(updates, 'enabled')) defaults.enabled = true;
  const result = await EmailTemplate.updateOne(
    { key },
    entry ? { $set: updates, $setOnInsert: defaults } : { $set: updates },
    { upsert: Boolean(entry), runValidators: true },
  );
  if (!result.matchedCount && !result.upsertedCount) return res.status(404).json({ error: 'Email template not found.' });
  recordAudit(req, 'email.settings', { targetType: 'EmailTemplate', targetId: key, meta: updates });
  res.json({ key });
});

router.post('/:key/send', emailBlastLimit, async (req, res) => {
  const { recipient, requestId } = req.body || {};
  const to = textField(recipient, 254);
  if (!to || !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(to)) return res.status(400).json({ error: 'Enter one recipient email address.' });
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) return res.status(400).json({ error: 'Invalid send request.' });
  if (!process.env.RESEND_API_KEY) return res.status(503).json({ error: 'Email sending is currently unavailable.' });
  const template = await EmailTemplate.findOne({ key: req.params.key, kind: 'custom' }).lean();
  if (!template) return res.status(404).json({ error: 'Custom email not found.' });
  if (!template.enabled) return res.status(409).json({ error: 'Enable this email before sending it.' });
  try {
    const result = await sendTracked(template.key, buildCustomEmail(template, to), { idempotencyKey: 'admin-manual/' + template.key + '/' + requestId });
    if (!result) return res.status(409).json({ error: 'This email was paused before it could be sent.' });
    recordAudit(req, 'email.send', { targetType: 'EmailTemplate', targetId: template.key });
    res.json({ sent: true });
  } catch (err) {
    console.error('[admin/emails] send failed', err.code || err.name);
    res.status(502).json({ error: 'The provider did not accept this email. Check activity before retrying.' });
  }
});

module.exports = router;
