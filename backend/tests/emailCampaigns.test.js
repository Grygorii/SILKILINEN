import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
const mongoose = require('mongoose');
const express = require('express');
const cookies = require('cookie-parser');
const jwt = require('jsonwebtoken');
const Campaign = require('../models/EmailCampaign');
const Activity = require('../models/EmailActivity');
const Newsletter = require('../models/Newsletter');
const Customer = require('../models/Customer');
const OptOut = require('../models/MarketingOptOut');
const Promo = require('../models/PromoCode');
const { digest, audienceKey, KEY } = require('../services/emailCampaigns');
const { csrf } = require('../middleware/csrf');
const { sign } = require('../utils/unsubscribeSign');
const { processEmailFollowUps } = require('../services/emailFollowUps');

let mongo, server, base;
const nativeFetch = global.fetch;
const email = 'buyer@example.test';
const newcomer = 'previous-buyer@example.test';

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ binary: { version: '7.0.24' }, replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri(), { dbName: 'email_campaign_tests' });
  await Promise.all([Campaign, Activity, Newsletter, Customer, OptOut, Promo].map(model => model.init()));
  const app = express();
  app.use(express.json(), cookies(), csrf);
  app.use('/admin', require('../routes/adminEmailCampaigns'));
  app.use('/api/campaign-unsubscribe', require('../routes/campaignUnsubscribe'));
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
}, 60000);

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

function admin(path, body) {
  const token = jwt.sign({ role: 'admin', userId: 'fixture' }, process.env.JWT_SECRET);
  return nativeFetch(base + '/admin' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Cookie: 'token=' + token, 'X-CSRF-Token': '1', 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('email campaigns', () => {
  it('requires a confirmed eligible audience, sends once, and removes an opt-out from every related draft', async () => {
    vi.stubEnv('RESEND_API_KEY', 'resend-fixture');
    const sent = [];
    vi.stubGlobal('fetch', async (url, options) => {
      if (new URL(url).hostname !== 'api.resend.com') return nativeFetch(url, options);
      sent.push(JSON.parse(options.body));
      return Response.json({ id: 'campaign-fixture' });
    });
    await Promo.create({ code: 'SILK10', type: 'percentage', value: 10 });
    await Newsletter.create({ email, source: 'website' });
    const fields = { name: 'Christmas', subject: 'Gifts in silk', body: 'A <gift> this Christmas.', promoCode: 'SILK10' };
    const { id } = await admin('/', fields).then(r => r.json());
    const other = await Campaign.create({ ...fields, campaignKey: 'second', audience: [digest(email, await audienceKey())] });
    const responses = await admin('/' + id + '/audience', { addresses: email.toUpperCase() + '\n' + email + '\n' + newcomer }).then(r => r.json());
    expect(responses).toMatchObject({ total: 2, duplicates: 1 });
    const draft = await admin('/' + id).then(r => r.json());
    expect(draft).toMatchObject({ eligible: 1, audienceCount: 2, status: 'draft', offerPercent: 10 });
    expect(JSON.stringify(draft)).not.toContain(email);
    expect(draft.preview).toContain('&lt;gift&gt;');
    expect(await processEmailFollowUps()).toBe(0);
    expect((await admin('/' + id + '/launch', { confirmedCount: 2, confirmedOffer: 10 })).status).toBe(409);
    expect((await admin('/' + id + '/launch', { confirmedCount: 1, confirmedOffer: 10 })).status).toBe(202);
    expect((await admin('/' + id + '/launch', { confirmedCount: 1, confirmedOffer: 10 })).status).toBe(409);
    await admin('/' + id + '/state', { status: 'paused' });
    expect(await processEmailFollowUps()).toBe(0);
    await admin('/' + id + '/state', { status: 'queued' });
    expect(await processEmailFollowUps()).toBe(1);
    expect(await processEmailFollowUps()).toBe(0);
    expect(sent).toHaveLength(1);
    expect([sent[0].to].flat()).toEqual([email]);
    expect(sent[0].headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const job = await Activity.findOne({ key: KEY });
    const url = base + '/api/campaign-unsubscribe?id=' + job.id + '&sig=' + sign(job.id, 'campaign-email');
    expect((await nativeFetch(url)).status).toBe(200);
    expect(await OptOut.countDocuments()).toBe(0);
    expect((await nativeFetch(url, { method: 'POST' })).status).toBe(200);
    expect((await nativeFetch(url, { method: 'POST' })).status).toBe(200);
    expect((await Campaign.findById(other.id)).audience).toHaveLength(0);
    expect((await Newsletter.findOne({ email })).isUnsubscribed).toBe(true);
    const notices = await admin('/').then(r => r.json());
    expect(notices.unread).toBe(1);
    expect(await OptOut.countDocuments()).toBe(1);
    expect(await admin('/' + other.id + '/audience', { addresses: email }).then(r => r.json())).toMatchObject({ total: 0, suppressed: 1 });
  }, 30000);
});
