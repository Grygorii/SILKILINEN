import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');
const cookies = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { csrf } = require('../middleware/csrf');
const router = require('../routes/adminEmailInbox');
const EmailActivity = require('../models/EmailActivity');
const nativeFetch = global.fetch;
const mailbox = 'hello@silkilinen.com';
const inbox = '11111111-1111-4111-8111-111111111111';
const thread = '22222222-2222-4222-8222-222222222222';
const message = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const sent = '55555555-5555-4555-8555-555555555555';

let server, base;
function api(path, options = {}) {
  const { method = 'GET', body, admin = true, csrfToken = true } = options;
  return nativeFetch(base + path, {
    method,
    headers: {
      ...(admin ? { Cookie: 'token=' + jwt.sign({ role: 'admin' }, process.env.JWT_SECRET) } : {}),
      ...(csrfToken ? { 'X-CSRF-Token': '1' } : {}),
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

beforeAll(async () => {
  const app = express();
  app.use(express.json(), cookies(), csrf, router);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});

afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
});

describe('Resend customer inbox', () => {
  it('uses a separate server key and restricts reads and replies to the support inbox', async () => {
    vi.stubEnv('RESEND_INBOX_API_KEY', '');
    const history = vi.spyOn(EmailActivity, 'updateOne').mockResolvedValue({});
    const replies = [];
    const provider = vi.fn(async (url, options) => {
      const target = new URL(url);
      expect(target.origin).toBe('https://api.resend.com');
      expect(options.headers.Authorization).toBe('Bearer inbox-key-fixture');
      if (decodeURIComponent(target.pathname) === '/inboxes/' + mailbox) {
        return Response.json({ id: inbox, email_address: mailbox, unread: 2, last_received: '2026-11-29T10:00:00Z' });
      }
      const basePath = '/inboxes/' + inbox + '/threads';
      const original = { id: message, direction: 'inbound', subject: 'Availability', from: 'Customer <buyer@example.test>', to: [mailbox],
        reply_to: ['reply@example.test'], text: 'Is it in stock?', html: '<p>Extra</p>', attachments: [{ filename: 'order.pdf' }] };
      if (target.pathname === basePath) {
        expect(target.searchParams.get('folders')).toBe('inbox');
        expect(target.searchParams.get('read')).toBe('false');
        return Response.json({ has_more: true, data: [{ id: thread, subject: 'Availability', email_count: 1, read: false }] });
      }
      if (target.pathname === basePath + '/' + thread && options.method === 'PATCH') {
        expect(JSON.parse(options.body)).toEqual({ read: true });
        return Response.json({ id: thread });
      }
      const emailsPath = basePath + '/' + thread + '/emails';
      if (target.pathname === emailsPath) return Response.json({ data: [original], has_more: false });
      if (target.pathname === emailsPath + '/' + message) return Response.json(original);
      if (target.pathname === emailsPath + '/' + message + '/reply') {
        expect(options.headers['Idempotency-Key']).toBe('silkilinen-inbox/' + message + '/' + requestId);
        replies.push(JSON.parse(options.body));
        return Response.json({ id: sent });
      }
      throw new Error('Unexpected provider path');
    });
    vi.stubGlobal('fetch', provider);

    expect((await api('/', { admin: false })).status).toBe(401);
    expect((await api('/')).status).toBe(503);
    expect(provider).not.toHaveBeenCalled();
    vi.stubEnv('RESEND_INBOX_API_KEY', 'inbox-key-fixture');
    expect((await api('/?after=invalid')).status).toBe(400);
    expect((await api('/not-a-thread')).status).toBe(404);
    expect((await api('/summary', { admin: false })).status).toBe(401);
    const summary = await api('/summary');
    expect(summary.headers.get('cache-control')).toBe('no-store');
    expect(await summary.json()).toEqual({ unread: 2 });
    const list = await api('/?filter=unread');
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toBe('no-store');
    expect(await list.json()).toMatchObject({ entries: [{ id: thread, subject: 'Availability' }], next: thread, unread: 2 });
    expect(await api('/' + thread).then(result => result.json())).toMatchObject({
      entries: [{ direction: 'inbound', subject: 'Availability', replyTo: ['reply@example.test'], text: 'Is it in stock?', html: '', attachments: ['order.pdf'] }],
    });
    expect((await api('/' + thread, { method: 'PATCH', body: { read: true } })).status).toBe(204);
    const replyPath = '/' + thread + '/messages/' + message + '/reply';
    const body = { text: ' Yes, it is. ', requestId, to: 'other@example.test' };
    expect((await api(replyPath, { method: 'POST', body, csrfToken: false })).status).toBe(403);
    const reply = await api(replyPath, { method: 'POST', body });
    expect(reply.status).toBe(201);
    expect(await reply.json()).toEqual({ id: sent });
    expect(history).toHaveBeenCalledExactlyOnceWith({ providerId: sent }, { $setOnInsert: {
      key: 'inbox-reply', process: 'Customer inbox', recipient: 'reply@example.test', subject: 'Availability',
      status: 'sent', providerId: sent, occurredAt: expect.any(Date),
    } }, { upsert: true });

    expect(replies).toEqual([{ text: 'Yes, it is.' }]);
    for (const subject of [' ', 'hello\r\nBcc: other@example.test', 'a'.repeat(2001), null]) {
      expect((await api(replyPath, { method: 'POST', body: { ...body, subject } })).status).toBe(400);
    }
    const custom = { ...body, subject: ' Re: New question ' };
    expect((await api(replyPath, { method: 'POST', body: custom })).status).toBe(201);
    expect(replies.slice(1)).toEqual([{ text: 'Yes, it is.', subject: 'Re: New question' }]);
    expect(history.mock.calls.at(-1)[1].$setOnInsert.subject).toBe('Re: New question');
  });
});

