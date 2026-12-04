const mongoose = require('mongoose');
const { Resend } = require('resend');
const EmailTemplate = require('../models/EmailTemplate');
const EmailActivity = require('../models/EmailActivity');
const { catalog, followUps } = require('./emailCatalog');

let resend;
function fromAddress() {
  return process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
}

function transport() {
  if (!resend) resend = new Resend(process.env.RESEND_API_KEY);
  return resend;
}

function canReadSettings() {
  return mongoose.connection.readyState === 1;
}

async function isEmailPaused(key) {
  if (process.env.NODE_ENV === 'test' && !canReadSettings()) return false;
  return Boolean(await EmailTemplate.exists({ key, enabled: false }));
}

async function logActivity(activity) {
  try {
    if (activity.providerId) {
      await EmailActivity.updateOne({ providerId: activity.providerId }, { $setOnInsert: activity }, { upsert: true });
    } else {
      await EmailActivity.create(activity);
    }
  } catch (err) {
    if (err.code !== 11000) console.error('[email-activity] write failed', activity.key, err.code || err.name);
  }
}

async function trackEmailAttempt(details, send) {
  let data;
  try {
    data = await send();
  } catch (err) {
    await logActivity({ ...details, status: 'failed', failure: err.code || 'send_failed', occurredAt: new Date() });
    throw err;
  }
  await logActivity({ ...details, status: 'sent', providerId: data.id, occurredAt: new Date() });
  return data;
}

async function deliver(message, idempotencyKey) {
  const { data, error } = await transport().emails.send(
    { from: fromAddress(), ...message },
    idempotencyKey ? { idempotencyKey } : undefined,
  );
  if (!error && data?.id) return data;
  const failure = new Error(error?.message || 'Email provider did not accept the message');
  failure.code = error?.name || 'no_provider_id';
  throw failure;
}

async function scheduleFollowUps(key, orderId, recipient, sentAt) {
  const templates = await EmailTemplate.find({ kind: 'custom', trigger: key, enabled: true }).lean();
  if (!templates.length) return;
  await EmailActivity.bulkWrite(templates.map(template => ({
    updateOne: {
      filter: { key: template.key, orderId, trigger: key },
      update: { $setOnInsert: {
        process: template.process,
        recipient,
        subject: template.subject,
        body: template.body,
        sender: fromAddress(),
        status: 'scheduled',
        occurredAt: sentAt,
        dueAt: new Date(sentAt.getTime() + template.delayHours * 3600_000),
      } },
      upsert: true,
    },
  })), { ordered: false });
}

async function sendTracked(key, message, { idempotencyKey, orderId, emergency = false } = {}) {
  if (!process.env.RESEND_API_KEY || !message.to) return null;
  const entry = Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : null;
  let settings = null;
  let record = !(process.env.NODE_ENV === 'test' && !canReadSettings());
  if (emergency && !canReadSettings()) record = false;
  if (record) {
    try {
      settings = await EmailTemplate.findOne({ key }).lean();
    } catch (err) {
      if (!emergency) throw err;
      record = false;
    }
  }
  if (settings?.enabled === false || (!entry && !settings)) return null;

  const send = () => deliver(message, idempotencyKey);
  const data = record ? await trackEmailAttempt({
    key, process: settings?.process || entry.process, recipient: message.to, subject: message.subject,
  }, send) : await send();

  if (record && orderId && followUps.has(key)) {
    try {
      await scheduleFollowUps(key, orderId, message.to, new Date());
    } catch (err) {
      if (err.code !== 11000) console.error('[email-follow-up] scheduling failed', key, err.code || err.name);
    }
  }
  return { data, error: null };
}

module.exports = { deliver, fromAddress, isEmailPaused, sendTracked, trackEmailAttempt };
