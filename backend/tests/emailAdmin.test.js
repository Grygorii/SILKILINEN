import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { MongoMemoryServer } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
const express = require('express');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Order = require('../models/Order');
const EmailTemplate = require('../models/EmailTemplate');
const EmailActivity = require('../models/EmailActivity');
const { csrf } = require('../middleware/csrf');
const adminEmails = require('../routes/adminEmails');
const { catalog } = require('../services/emailCatalog');
const { sendOrderConfirmation } = require('../services/email');
const { processEmailFollowUps } = require('../services/emailFollowUps');

const sendRequests = [];
const nativeFetch = globalThis.fetch;
const adminToken = jwt.sign({ role: 'admin', userId: 'fixture-admin' }, process.env.JWT_SECRET);
let mongo;
let server;
let base;
let failProvider = false;
const recipient = 'buyer@example.test';
const draft = {
  name: 'Order care', process: 'Care instructions', subject: 'Care notes', body: 'Hand wash <gently>.',
  trigger: 'order-confirmation', delayHours: 2,
};
const hour = 3600_000;

function request(path = '', { method = 'GET', body, auth = true } = {}) {
  const headers = { 'X-CSRF-Token': '1', 'Content-Type': 'application/json' };
  if (auth) headers.Cookie = 'token=' + adminToken;
  return nativeFetch(base + path, { method, headers, body: body && JSON.stringify(body) });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: '7.0.24' } });
  await mongoose.connect(mongo.getUri(), { dbName: 'email_admin_tests' });
  await Promise.all([Order.init(), EmailTemplate.init(), EmailActivity.init()]);
  const app = express();
  app.use(express.json(), cookieParser(), csrf);
  app.use('/emails', adminEmails);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/emails';
});

beforeEach(async () => {
  await Promise.all([Order.deleteMany(), EmailTemplate.deleteMany(), EmailActivity.deleteMany()]);
  sendRequests.length = 0;
  failProvider = false;
  vi.stubEnv('RESEND_API_KEY', 'fixture-email-key');
  vi.stubGlobal('fetch', async (url, options) => {
    if (new URL(url).hostname !== 'api.resend.com') return nativeFetch(url, options);
    sendRequests.push(JSON.parse(options.body));
    return failProvider ? Response.json({ message: 'Fixture rejection' }, { status: 422 })
      : Response.json({ id: 'mail-' + sendRequests.length });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

describe('email admin', () => {
  it('protects customer history, previews every live builder, and prevents paused sends', async () => {
    expect((await request('/activity', { auth: false })).status).toBe(401);
    const configured = await request().then(response => response.json());
    expect(configured.templates).toHaveLength(Object.keys(catalog).length);
    for (const template of configured.templates) {
      const preview = await request('/' + template.key + '/preview').then(response => response.json());
      expect(preview.subject).toBeTruthy();
      expect(preview.html || preview.text).toBeTruthy();
    }
    const paused = await request('/order-confirmation', { method: 'PATCH', body: { enabled: false, process: 'Payment' } });
    expect(paused.status).toBe(200);
    const order = await Order.create({ status: 'paid', customerEmail: recipient });
    expect(await sendOrderConfirmation(order)).toBe(false);
    expect(sendRequests).toHaveLength(0);
    expect(await EmailActivity.countDocuments()).toBe(0);

    await request('/order-confirmation', { method: 'PATCH', body: { enabled: true } });
    failProvider = true;
    await expect(sendOrderConfirmation(order)).rejects.toThrow('Fixture rejection');
    failProvider = false;
    expect(await sendOrderConfirmation(order)).toBe(true);
    const history = await request('/activity?recipient=' + encodeURIComponent(recipient)).then(response => response.json());
    expect(history.activity).toEqual(expect.arrayContaining([
      expect.objectContaining({ recipient, status: 'sent', process: 'Payment', providerId: 'mail-2' }),
      expect.objectContaining({ recipient, status: 'failed', process: 'Payment' }),
    ]));
  });

  it('waits for activation and the configured delay, and claims each follow-up once', async () => {
    const creation = await request('', { method: 'POST', body: draft });
    expect(creation.status).toBe(201);
    const { key } = await creation.json();
    const preview = await request('/' + key + '/preview').then(response => response.json());
    expect(preview.html).toContain('Hand wash &lt;gently&gt;.');
    expect((await request('/' + key + '/send', {
      method: 'POST', body: { recipient, requestId: 'f5219410-53bc-4eaf-83f4-4b62b3a52d0c' },
    })).status).toBe(409);
    const first = await Order.create({ status: 'paid', customerEmail: recipient });
    await sendOrderConfirmation(first);
    expect(await EmailActivity.countDocuments({ key })).toBe(0);

    await request('/' + key, { method: 'PATCH', body: { enabled: true } });
    const second = await Order.create({ status: 'paid', customerEmail: recipient });
    await sendOrderConfirmation(second);
    await sendOrderConfirmation(second);
    const scheduled = await EmailActivity.findOne({ key, status: 'scheduled' }).lean();
    expect(scheduled.dueAt - scheduled.occurredAt).toBe(2 * hour);
    expect(await EmailActivity.countDocuments({ key })).toBe(1);
    expect(await processEmailFollowUps(new Date(scheduled.dueAt - 1))).toBe(0);

    await request('/' + key, { method: 'PATCH', body: { enabled: false } });
    expect(await processEmailFollowUps(scheduled.dueAt)).toBe(0);
    await request('/' + key, { method: 'PATCH', body: { enabled: true } });
    const counts = await Promise.all([processEmailFollowUps(scheduled.dueAt), processEmailFollowUps(scheduled.dueAt)]);
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(sendRequests.at(-1)).toMatchObject({ to: recipient, subject: draft.subject });
    expect(await EmailActivity.findOne({ key, status: 'sent' })).toBeTruthy();
  });
});
