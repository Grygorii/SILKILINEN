'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth } = require('../middleware/auth');
const { trackEmailAttempt } = require('../services/emailDelivery');

const EmailActivity = require('../models/EmailActivity');
const router = express.Router();
const mailbox = 'hello@silkilinen.com';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const filters = new Set(['inbox', 'unread', 'sent', 'archive']);
let cachedInbox;

class InboxError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function resend(path, options = {}) {
  let response;
  try {
    response = await fetch('https://api.resend.com' + path, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: 'Bearer ' + process.env.RESEND_INBOX_API_KEY.trim(),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new InboxError(502, 'Resend did not respond. Please try again.');
  }
  if (response.status === 401 || response.status === 403) {
    throw new InboxError(503, 'Resend denied inbox access. Check the connection in Railway.');
  }
  if (response.status === 404) throw new InboxError(404, 'Resend could not find this inbox or conversation.');
  if (response.status === 429) throw new InboxError(429, 'Resend is temporarily limiting requests. Please try again shortly.');
  if (response.status === 409) throw new InboxError(409, 'Resend is already processing this reply. Wait a moment and retry.');
  if (!response.ok) throw new InboxError(502, 'Resend could not complete this request.');
  return response.status === 204 ? null : response.json();
}

async function getInbox(refresh = false) {
  if (!refresh && cachedInbox?.expires > Date.now()) return cachedInbox.value;
  const value = await resend('/inboxes/' + encodeURIComponent(mailbox));
  if (!uuid.test(value?.id ?? '') || value?.email_address?.toLowerCase() !== mailbox) {
    throw new InboxError(502, 'Resend returned a different inbox.');
  }
  cachedInbox = { value, expires: Date.now() + 5 * 60_000 };
  return value;
}

function string(value, max = 400) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function addresses(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === 'string').map(item => string(item)) : [];
}

function thread(item) {
  return {
    id: item.id,
    subject: string(item.subject, 2000),
    from: string(item.from),
    to: addresses(item.to),
    folder: string(item.folder, 20),
    emailCount: item.email_count,
    read: item.read === true,
    receivedAt: string(item.received_at, 46),
  };
}

function message(item) {
  return {
    id: item.id,
    direction: item.direction,
    subject: string(item.subject, 2000),
    from: string(item.from),
    to: addresses(item.to),
    replyTo: addresses(item.reply_to),
    text: string(item.text, 200000),
    html: item.text?.trim() ? '' : string(item.html, 200000),
    receivedAt: string(item.received_at, 46),
    attachments: Array.isArray(item.attachments) ? item.attachments.map(file => string(file.filename) || 'Attachment') : [],
  };
}

function list(result, transform) {
  if (!Array.isArray(result?.data)) throw new InboxError(502, 'Resend returned an unexpected list.');
  const entries = result.data.filter(item => item && uuid.test(item.id)).map(transform);
  return { entries, next: result.has_more ? entries.at(-1)?.id ?? null : null };
}

function pageQuery(after) {
  if (after !== undefined && (typeof after !== 'string' || !uuid.test(after))) {
    throw new InboxError(400, 'Invalid page cursor.');
  }
  const query = new URLSearchParams({ limit: '20' });
  if (after) query.set('after', after);
  return query;
}

async function threadPath(threadId) {
  const inbox = await getInbox();
  return '/inboxes/' + inbox.id + '/threads/' + threadId;
}

const replyLimit = rateLimit({
  windowMs: 60 * 1000, max: 12, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many replies in a short time. Wait a minute and try again.' },
});

router.use(requireAuth);
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!process.env.RESEND_INBOX_API_KEY?.trim()) {
    return res.status(503).json({ error: 'The Resend inbox connection needs a server credential.', code: 'inbox_disconnected' });
  }
  next();
});
for (const param of ['threadId', 'messageId']) {
  router.param(param, (_req, res, next, value) => {
    if (!uuid.test(value)) return res.status(404).json({ error: 'Conversation or message not found.' });
    next();
  });
}

// The dashboard needs only a count, never senders or message content.
router.get('/summary', async (_req, res) => {
  const { unread } = await getInbox(true);
  if (!Number.isSafeInteger(unread) || unread < 0) throw new InboxError(502, 'Inbox count unavailable.');
  res.json({ unread });
});

router.get('/', async (req, res) => {
  const { filter = 'inbox', after } = req.query;
  if (!filters.has(filter)) throw new InboxError(400, 'Invalid inbox view.');
  const query = pageQuery(after);
  query.set('folders', filter === 'unread' ? 'inbox' : filter);
  if (filter === 'unread') query.set('read', 'false');
  const inbox = await getInbox(true);
  const page = list(await resend('/inboxes/' + inbox.id + '/threads?' + query), thread);
  res.json({ ...page, unread: inbox.unread, lastReceived: inbox.last_received });
});

// Look up the provider ID from an existing send, never from a client-supplied URL.
router.get('/outgoing/:activityId', async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.activityId)) throw new InboxError(404, 'Message not found.');
  const record = await EmailActivity.findOne({ _id: req.params.activityId, status: 'sent' })
    .select('providerId key recipient').lean();
  if (!record?.recipient || !uuid.test(record.providerId || '')) {
    throw new InboxError(404, 'This message is no longer available.');
  }
  const email = await resend('/emails/' + record.providerId);
  const hidden = ['magic-link', 'basket-saved'].includes(record.key);
  res.json({
    event: string(email.last_event, 50),
    text: hidden ? 'Private sign-in or basket link hidden.' : email.text || '',
    html: hidden || email.text?.trim() ? '' : email.html || '',
    from: string(email.from),
  });
});

router.get('/:threadId', async (req, res) => {
  const query = pageQuery(req.query.after);
  const path = await threadPath(req.params.threadId);
  const page = list(await resend(path + '/emails?' + query), message);
  res.json(page);
});

router.patch('/:threadId', async (req, res) => {
  const { read } = req.body || {};
  if (typeof read !== 'boolean') throw new InboxError(400, 'Choose read or unread.');
  await resend(await threadPath(req.params.threadId), { method: 'PATCH', body: JSON.stringify({ read }) });
  res.sendStatus(204);
});

router.post('/:threadId/messages/:messageId/reply', replyLimit, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const requested = req.body?.subject;
  if (requested !== undefined && (typeof requested !== 'string' || !requested.trim() ||
      requested.length > 2000 || /[\r\n\0]/.test(requested))) {
    throw new InboxError(400, 'Enter a single-line subject of up to 2,000 characters.');
  }
  const requestId = req.body?.requestId;
  if (!text || text.length > 20000 || typeof requestId !== 'string' || !uuid.test(requestId)) {
    throw new InboxError(400, 'Enter a reply of up to 20,000 characters.');
  }
  const path = (await threadPath(req.params.threadId)) + '/emails/' + req.params.messageId;
  const original = await resend(path);
  if (original?.direction !== 'inbound') throw new InboxError(409, 'Select a received message to reply to.');
  const replyTo = addresses(original.reply_to)[0] || string(original.from);
  const recipient = (replyTo.match(/<([^<>]+)>\s*$/)?.[1] || replyTo).trim();
  const subject = requested?.trim() || string(original.subject, 2000).trim() || 'Inbox reply';
  const sent = await trackEmailAttempt({ key: 'inbox-reply', process: 'Customer inbox', recipient, subject }, async () => {
    const result = await resend(path + '/reply', {
      method: 'POST',
      body: JSON.stringify({ text, subject: requested?.trim() }),
      headers: { 'Idempotency-Key': 'silkilinen-inbox/' + req.params.messageId + '/' + requestId },
    });
    if (!uuid.test(result?.id ?? '')) throw new InboxError(502, 'Resend did not confirm the reply. Retry this same message.');
    return result;
  });
  res.status(201).json({ id: sent.id });
});

router.use((error, req, res, _next) => {
  if (error instanceof InboxError) return res.status(error.status).json({ error: error.message });
  req.log?.warn({ type: error.name }, 'Resend inbox request failed');
  res.status(502).json({ error: 'Resend could not complete this request.' });
});

module.exports = router;

