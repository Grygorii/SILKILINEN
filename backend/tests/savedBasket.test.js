import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { MongoMemoryServer } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
const express = require('express');
const mongoose = require('mongoose');
const Product = require('../models/Product');
const Bundle = require('../models/Bundle');
const SavedBasket = require('../models/SavedBasket');
const { csrf } = require('../middleware/csrf');
const email = require('../services/email');
const rates = vi.spyOn(require('../services/exchangeRates'), 'getRates').mockResolvedValue({ EUR: 1 });
const send = vi.spyOn(email, 'sendSavedBasket').mockResolvedValue(true);
const recovery = require('../routes/cartRecovery');
const { checkoutRouter } = require('../routes/checkoutV2');

let database, server, base;
const productId = new mongoose.Types.ObjectId();
const bundleId = new mongoose.Types.ObjectId();
const items = [
  { productId: String(productId), name: 'Navy silk', colour: 'Navy', size: 'M', quantity: 2, price: 0.01 },
  { bundleId: String(bundleId), quantity: 1, price: 0.01 },
];
const delivery = { country: 'GB', methodId: 'standard' };
function post(path, body, csrfHeader = true) {
  return fetch(base + path, { method: 'POST', headers: {
    'Content-Type': 'application/json', ...(csrfHeader ? { 'X-CSRF-Token': '1' } : {}),
  }, body: JSON.stringify(body) });
}

beforeAll(async () => {
  database = await MongoMemoryServer.create({ binary: { version: '7.0.24' } });
  await mongoose.connect(database.getUri(), { dbName: 'saved_basket_test' });
  await SavedBasket.init();
  await Product.collection.insertOne({
    _id: productId, name: 'Navy silk', price: 49, status: 'active', totalStock: 10,
    image: 'https://example.com/silk.jpg',
    variants: [{ colour: 'Navy', size: 'M', stockLevel: 10 }], collections: [],
  });
  await Bundle.collection.insertOne({
    _id: bundleId, name: 'Silk set', status: 'active', discountPercent: 10, products: [{ productId }],
  });
  const app = express();
  app.use(express.json());
  app.use(csrf);
  app.use('/recovery', recovery);
  app.use('/checkout', checkoutRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});

afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await database?.stop();
  send.mockRestore();
  rates.mockRestore();
});

describe('basket delivery and the requested restore email', () => {
  it('prices the basket with the live checkout quote', async () => {
    const response = await post('/checkout/quote', { items: [items[0]], shippingCountry: 'GB', currency: 'EUR' });
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    const { orderSummary } = body;
    expect(orderSummary).toMatchObject({ shippingCountry: 'GB', subtotal: 98,
      shipping: { id: 'standard', deliveryMin: expect.any(Number), deliveryMax: expect.any(Number) } });
    expect(orderSummary.total).toBeCloseTo(orderSummary.subtotal + orderSummary.shipping.cost);
    const elsewhere = await post('/checkout/quote', { items: [items[0]], shippingCountry: 'IE', currency: 'EUR' });
    expect(elsewhere.status).toBe(200);
    const ireland = (await elsewhere.json()).orderSummary;
    expect(ireland.shippingCountry).toBe('IE');
    expect(ireland.shipping.cost).toBeLessThan(orderSummary.shipping.cost);
    expect(ireland.total).toBeCloseTo(ireland.subtotal + ireland.shipping.cost);
  });

  it('deduplicates requests and restores exact canonical selections without exposing contact data', async () => {
    const request = { email: 'shopper@example.test', items, delivery, locale: 'fr' };
    expect((await post('/recovery/save-basket', request, false)).status).toBe(403);
    expect((await post('/recovery/save-basket', { ...request, items: [{ ...items[0], quantity: -1 }] })).status).toBe(400);

    const responses = await Promise.all([post('/recovery/save-basket', request), post('/recovery/save-basket', request)]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 429]);
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0][0];
    const link = new URL(message.link);
    expect(link.pathname).toBe('/fr/restore-basket');
    expect(link.search).toBe('');
    const token = link.hash.slice(1);
    expect(token).toHaveLength(43);
    const stored = await SavedBasket.findOne().lean();
    expect(stored._id).not.toContain(token);
    expect(JSON.stringify(stored)).not.toContain('shopper@example.test');

    for (let i = 0; i < 2; i++) {
      const response = await post('/recovery/restore-basket', { token });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const restored = await response.json();
      expect(Object.keys(restored).sort()).toEqual(['delivery', 'items']);
      expect(restored.delivery).toEqual(delivery);
      expect(restored.items).toEqual([
        expect.objectContaining({ productId: String(productId), colour: 'Navy', size: 'M', quantity: 2, price: 49, image: 'https://example.com/silk.jpg' }),
        expect.objectContaining({ bundleId: String(bundleId), quantity: 1, includedProducts: [{ productId: String(productId), name: 'Navy silk', quantity: 1 }] }),
      ]);
    }

    await SavedBasket.updateOne({ _id: stored._id }, { expiresAt: new Date(0) });
    expect((await post('/recovery/restore-basket', { token })).status).toBe(404);
  });
});
