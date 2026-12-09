import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { MongoMemoryServer } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
const express = require('express');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Order = require('../models/Order');
const Product = require('../models/Product');
const User = require('../models/User');
const Customer = require('../models/Customer');
const EmailTemplate = require('../models/EmailTemplate');
const EmailActivity = require('../models/EmailActivity');
const { csrf } = require('../middleware/csrf');
const adminEmails = require('../routes/adminEmails');
const { catalog, SILK_CARE } = require('../services/emailCatalog');
const { sendOrderConfirmation, sendAdminOrderNotification } = require('../services/email');
const { processEmailFollowUps } = require('../services/emailFollowUps');
const { queueSilkCareFollowUps } = require('../services/silkCareFollowUp');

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
  await Promise.all([Order.init(), Product.init(), Customer.init(), EmailTemplate.init(), EmailActivity.init()]);
  const app = express();
  app.use(express.json(), cookieParser(), csrf);
  app.use('/emails', adminEmails);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/emails';
});

beforeEach(async () => {
  await Promise.all([Order.deleteMany(), Product.deleteMany(), Customer.deleteMany(), User.deleteMany(), EmailTemplate.deleteMany(), EmailActivity.deleteMany()]);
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

  it('sends one separate new-order alert to each admin and excludes customers', async () => {
    vi.stubEnv('ADMIN_EMAIL', ' OWNER@example.test ');
    await User.collection.insertMany([
      { email: 'owner@example.test', role: 'admin' },
      { email: 'new-admin@example.test', role: 'admin' },
      { email: recipient, role: 'customer' },
    ]);
    const order = await Order.create({ status: 'paid', customerEmail: recipient, total: 45 });

    await sendAdminOrderNotification(order);

    expect(sendRequests.map(message => message.to).sort()).toEqual([
      'new-admin@example.test', 'owner@example.test',
    ]);
    expect(await EmailActivity.countDocuments({ key: 'admin-order', status: 'sent' })).toBe(2);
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

  it('queues silk care seven days after an accepted check-in and rechecks delivery and marketing consent', async () => {
    const day = 24 * hour;
    const now = new Date();
    const reviewRequestSentAt = new Date(now.getTime() - 2 * day);
    const silk = await Product.create({ name: 'Ivory pillowcase', price: 30, materialComposition: '100% mulberry silk' });
    const linen = await Product.create({ name: 'Silk Road linen', price: 30, materialComposition: '100% linen' });
    const customer = email => Customer.create({ email, emailVerified: true, marketingConsent: true });
    const optedIn = await customer('delivered@example.test');
    const revoked = await customer('revoked@example.test');
    const waiting = await customer('waiting@example.test');
    const order = (buyer, patch = {}) => Order.create({
      status: 'delivered', customerId: buyer._id, customerEmail: buyer.email,
      reviewRequestSentAt, items: [{ name: silk.name, productId: silk._id }],
      ...patch,
    });
    const deliveredOrder = await order(optedIn, { status: 'shipped', customerReceivedAt: now });
    await order(revoked, { items: [{ name: 'Gift set', includedProducts: [{ productId: silk._id, name: silk.name }] }] });
    await order(waiting, { status: 'shipped' });
    const returned = await order(optedIn);
    await order(optedIn, { items: [{ name: linen.name, productId: linen._id }] });
    await order(optedIn, { reviewRequestSentAt: null });
    await order(optedIn, { reviewRequestSentAt: new Date(now.getTime() - 8 * day) });

    expect(await queueSilkCareFollowUps(now)).toBe(4);
    expect(await queueSilkCareFollowUps(now)).toBe(0);
    const dueAt = new Date(reviewRequestSentAt.getTime() + 7 * day);
    const jobs = await EmailActivity.find({ key: SILK_CARE.key }).lean();
    expect(jobs.map(job => job.dueAt)).toEqual([dueAt, dueAt, dueAt, dueAt]);
    expect(await processEmailFollowUps(new Date(dueAt.getTime() - 1))).toBe(0);
    await Customer.updateOne({ _id: revoked._id }, { $set: { marketingConsent: false } });
    await Order.updateOne({ _id: returned._id }, { $set: { status: 'returned' } });

    expect((await request('/silk-care', { method: 'PATCH', body: { enabled: false } })).status).toBe(200);
    expect(await processEmailFollowUps(dueAt)).toBe(0);
    expect((await request('/silk-care', { method: 'PATCH', body: { enabled: true } })).status).toBe(200);
    const workers = await Promise.all([processEmailFollowUps(dueAt), processEmailFollowUps(dueAt)]);
    expect(workers.reduce((sum, value) => sum + value, 0)).toBe(3);
    expect(sendRequests).toHaveLength(3);
    expect(sendRequests.every(message => message.text.includes('/care-guide'))).toBe(true);
    const promotional = sendRequests.find(message => message.to === optedIn.email);
    expect(promotional.text).toContain('utm_campaign=silk_care');
    expect(promotional.text).toContain('Unsubscribe from offers');
    expect(promotional.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    for (const message of sendRequests.filter(message => message.to !== optedIn.email)) {
      expect(message.text).not.toContain('utm_campaign=silk_care');
      expect(message.headers).toBeUndefined();
    }
    expect(await EmailActivity.findOne({ orderId: returned._id })).toMatchObject({ status: 'cancelled' });
    expect(await EmailActivity.findOne({ orderId: deliveredOrder._id })).toMatchObject({ status: 'sent' });

    const careOnly = await request('/silk-care/preview').then(response => response.json());
    const optedInPreview = await request('/silk-care/preview?variant=opted-in').then(response => response.json());
    expect(careOnly.html).not.toContain('explore the shop');
    expect(optedInPreview.html).toContain('explore the shop');
    expect(optedInPreview.html).not.toContain('utm_campaign=silk_care');
  });

  it('cancels silk care that was paused beyond its delivery window', async () => {
    const now = new Date();
    const order = await Order.create({
      customerEmail: recipient, status: 'delivered', reviewRequestSentAt: now, items: [{ name: 'Silk eye mask' }],
    });
    expect(await queueSilkCareFollowUps(now)).toBe(1);
    await request('/silk-care', { method: 'PATCH', body: { enabled: false } });
    expect(await processEmailFollowUps(new Date(now.getTime() + 10 * 24 * hour))).toBe(0);
    expect(sendRequests).toHaveLength(0);
    expect(await EmailActivity.findOne({ key: SILK_CARE.key, orderId: order._id })).toMatchObject({ status: 'cancelled' });
  });
});
