import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
const express = require('express');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const shipping = require('../services/shipping');
const SystemState = require('../models/SystemState');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const Order = require('../models/Order');
const { csrf } = require('../middleware/csrf');

const stripePath = require.resolve('stripe');
const realStripe = require('stripe');
let payment;
let webhookEvent;
const create = vi.fn(async params => {
  payment = { ...params, status: 'requires_payment_method', client_secret: 'fixture-secret', id: 'pi_delivery', created: 1780000000 };
  return payment;
});
const update = vi.fn(async (_id, params) => {
  payment = { ...payment, ...params };
  return payment;
});
require.cache[stripePath].exports = () => ({
  paymentIntents: { create, update, retrieve: async () => payment },
  webhooks: { constructEvent: () => webhookEvent },
});
vi.spyOn(require('../services/exchangeRates'), 'getRates').mockResolvedValue({ EUR: 1 });
vi.spyOn(require('../services/email'), 'sendOrderConfirmation').mockResolvedValue(false);
vi.spyOn(require('../services/email'), 'sendAdminOrderNotification').mockResolvedValue(false);
const { checkoutRouter, webhookRouter } = require('../routes/checkoutV2');
require.cache[stripePath].exports = realStripe;

let database;
let server;
let base;
const admin = 'token=' + jwt.sign({ role: 'admin', userId: 'fixture-admin' }, process.env.JWT_SECRET);
const buyerEmail = 'delivery-buyer@example.test';
const standard = { id: 'standard', label: 'Standard post', cost: 12, active: true, tracked: false, freeEligible: true, deliveryMin: 8, deliveryMax: 12 };
const tracked = { id: 'tracked', label: 'Tracked post', cost: 18, active: true, tracked: true, freeEligible: false, deliveryMin: 5, deliveryMax: 7 };

function call(path, options = {}) {
  const { method = 'GET', body, cookie } = options;
  return fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': '1', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function put(path, body, cookie = admin) {
  return call(path, { method: 'PUT', body, cookie });
}

beforeAll(async () => {
  database = await MongoMemoryReplSet.create({ binary: { version: '7.0.24' }, replSet: { count: 1 } });
  await mongoose.connect(database.getUri(), { dbName: 'delivery_settings' });
  await Promise.all([SystemState.init(), Customer.init(), Order.init(), Product.init()]);
  const app = express();
  app.use('/webhook', webhookRouter);
  app.use(express.json(), cookieParser(), csrf);
  app.use('/admin', require('../routes/adminShipping'));
  app.use('/shipping', require('../routes/shipping'));
  app.use('/checkout', checkoutRouter);
  app.use('/customers', require('../routes/customers'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});

afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (database) await database.stop();
  vi.restoreAllMocks();
});

describe('Delivery Costs', () => {
  it('updates destination availability and pricing through checkout, Stripe and the customer account', async () => {
    const countryPath = '/admin/delivery/country/JP';
    const offerPath = '/admin/delivery/offer';
    expect((await put(countryPath, { enabled: true, methods: [standard] }, '')).status).toBe(401);
    expect((await put('/admin/delivery/country/ZZ', { enabled: true, methods: [standard] })).status).toBe(400);
    expect((await put(countryPath, { enabled: true, methods: [{ ...standard, deliveryMax: 1 }] })).status).toBe(400);
    expect((await put(countryPath, { enabled: true, methods: [{ ...standard, active: false }] })).status).toBe(400);

    const initial = await call('/shipping').then(response => response.json());
    expect(initial.destinations.some(entry => entry.country === 'JP')).toBe(false);
    expect(initial.universalFreeThreshold).toBe(150);
    await put('/admin', { overrides: { Ireland: { cost: 6.5, freeThreshold: 140 } } });
    expect((await put(countryPath, { enabled: true, methods: [standard, tracked] })).status).toBe(200);
    expect((await put(offerPath, { enabled: false, threshold: 150 })).status).toBe(200);
    const live = await call('/shipping').then(response => response.json());
    expect(live.universalFreeThreshold).toBeNull();
    expect(live.destinations.find(entry => entry.country === 'IE').methods[0]).toMatchObject({ cost: 6.5, freeThreshold: null });
    expect(live.destinations.find(entry => entry.country === 'JP').methods.map(method => method.id)).toEqual(['standard', 'tracked']);

    const productId = new mongoose.Types.ObjectId();
    await Product.collection.insertOne({ _id: productId, name: 'Fixture silk', slug: 'fixture-silk', price: 160, status: 'active', totalStock: 5, variants: [], collections: [] });
    const customer = await Customer.create({ email: buyerEmail, firstName: 'Buyer', emailVerified: true, profileSource: 'account' });
    const cookie = 'customer_token=' + jwt.sign({ customerId: String(customer._id) }, process.env.JWT_CUSTOMER_SECRET);
    const address = await put('/customers/me', { defaultShippingAddress: { country: 'JP', city: 'Tokyo', line1: 'Sample address' } }, cookie);
    expect(address.status).toBe(200);
    expect((await address.json()).defaultShippingAddress.country).toBe('JP');

    const checkout = { items: [{ productId: String(productId), quantity: 1 }], email: buyerEmail, shippingCountry: 'JP', currency: 'EUR' };
    const quote = async body => call('/checkout/quote', { method: 'POST', body: { ...checkout, ...body } });
    expect((await quote({ shippingMethodId: 'made-up' })).status).toBe(409);
    const paidStandard = await quote({}).then(response => response.json());
    expect(paidStandard.orderSummary).toMatchObject({ total: 172, shipping: { id: 'standard', cost: 12, isFree: false } });
    expect(create).not.toHaveBeenCalled();

    await put(offerPath, { enabled: true, threshold: 150 });
    const freeStandard = await quote({}).then(response => response.json());
    expect(freeStandard.orderSummary).toMatchObject({ total: 160, shipping: { id: 'standard', cost: 0, isFree: true } });
    expect(freeStandard.orderSummary.shippingOptions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'tracked', cost: 18, isFree: false }),
    ]));

    const intent = await call('/checkout/create-intent', { method: 'POST', body: checkout });
    expect(intent.status).toBe(200);
    expect(payment.amount).toBe(16000);
    const chosen = await call('/checkout/update-intent', { method: 'POST', body: {
      paymentIntentId: payment.id, clientSecret: payment.client_secret, shippingCountry: 'JP', shippingMethodId: 'tracked',
    } });
    expect((await chosen.json()).orderSummary).toMatchObject({ total: 178, shipping: { id: 'tracked', cost: 18, tracked: true } });
    expect(payment.amount).toBe(17800);

    await put(countryPath, { enabled: true, methods: [standard, { ...tracked, label: 'New tracked rate', cost: 22, deliveryMax: 9 }] });
    payment = { ...payment, status: 'succeeded', shipping: { name: 'Buyer', address: { country: 'JP' } } };
    webhookEvent = { type: 'payment_intent.succeeded', data: { object: payment } };
    expect((await call('/webhook', { method: 'POST', body: {} })).status).toBe(200);
    const order = await Order.findOne({ stripePaymentIntentId: payment.id }).lean();
    const account = await call('/customers/me/orders/' + order._id, { cookie }).then(response => response.json());
    expect(account).toMatchObject({
      total: 178, chargedTotal: 178, shippingCost: 18, shippingMethod: 'Tracked post', shippingMethodId: 'tracked',
      shippingTracked: true, shippingDeliveryMin: 5, shippingDeliveryMax: 7,
    });

    await put(countryPath, { enabled: false, methods: [standard, tracked] });
    expect((await quote({})).status).toBe(409);
    const final = await call('/shipping').then(response => response.json());
    expect(final.destinations.some(entry => entry.country === 'JP')).toBe(false);
    expect(shipping.calculateShipping('IE', 140)).toMatchObject({ cost: 6.5, freeThreshold: 150 });
  });
});
