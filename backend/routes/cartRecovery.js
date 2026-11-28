const express = require('express');
const router = express.Router();
const Cart = require('../models/Cart');
const SavedBasket = require('../models/SavedBasket');
const { createHash, createHmac, randomBytes } = require('node:crypto');
const rateLimit = require('express-rate-limit');
const { validateBasketItems } = require('./checkoutV2');
const { sendSavedBasket } = require('../services/email');
const { siteUrl } = require('../config/site');
const { verify: verifyUnsub } = require('../utils/unsubscribeSign');

function unsubscribedPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Unsubscribed — SILKILINEN</title>
<style>body{margin:0;padding:40px 16px;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;text-align:center;}
h1{font-family:Georgia,serif;font-weight:400;font-size:28px;color:#1a1916;letter-spacing:4px;}
p{font-size:14px;color:#5a5650;line-height:1.8;max-width:400px;margin:16px auto 0;}
a{color:#1a1916;}
</style></head>
<body>
<p style="font-family:Georgia,serif;font-size:18px;letter-spacing:6px;color:#1a1916;">SILKILINEN</p>
<h1>Unsubscribed</h1>
<p>You won't receive any more cart reminder emails from us. You'll still get order confirmation and shipping updates for any purchases.</p>
<p style="margin-top:24px;"><a href="https://silkilinen.com">Return to the shop</a></p>
</body></html>`;
}

// GET /api/cart-recovery/unsubscribe?oid=<base64url-cartId>&sig=<hmac>
// One-click unsubscribe from cart-recovery emails for this cart. The HMAC sig
// makes the link unforgeable so nobody can unsubscribe another shopper's cart.
router.get('/unsubscribe', async function(req, res) {
  try {
    const { oid, sig } = req.query;
    if (typeof oid !== 'string' || !oid) return res.status(400).send('Missing reference.');

    const cartId = Buffer.from(oid, 'base64url').toString('utf8');
    if (!verifyUnsub(cartId, sig)) return res.status(403).send('This link is invalid.');
    const cart = await Cart.findById(cartId).select('_id recoveryUnsubscribed');

    // The cart may have already converted (purchase deletes it) or expired —
    // still show a clean confirmation, never an error.
    if (cart && !cart.recoveryUnsubscribed) {
      await Cart.updateOne({ _id: cart._id }, { $set: { recoveryUnsubscribed: true } }, { timestamps: false });
    }

    res.send(unsubscribedPage());
  } catch (err) {
    console.error('[cart-recovery unsubscribe]', err.message);
    res.status(500).send('Something went wrong. Please try again.');
  }
});

const saveLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many basket requests. Please try again later.' },
});
const WEEK_MS = 7 * 86400000;
const SEND_WINDOW_MS = 10 * 60 * 1000;
const ITEM_ID = /^[a-f0-9]{24}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const validLocale = input => ['de', 'fr', 'it', 'es'].includes(input) ? input : 'en';
const stringValue = value => typeof value === 'string' ? value : '';

function basketLines(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) return;
  const lines = items.map(item => ({
    productId: stringValue(item?.productId),
    bundleId: stringValue(item?.bundleId),
    quantity: item?.quantity,
    name: stringValue(item?.name).slice(0, 180),
    colour: stringValue(item?.colour),
    size: stringValue(item?.size),
  }));
  if (lines.some(line => (line.bundleId ? line.productId || !ITEM_ID.test(line.bundleId) : !ITEM_ID.test(line.productId))
    || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99
    || line.colour.length > 100 || line.size.length > 100)) return;
  return lines;
}

function savedDelivery(value) {
  const country = stringValue(value?.country);
  const methodId = stringValue(value?.methodId);
  return {
    country: /^[A-Z]{2}$/.test(country) ? country : '',
    methodId: /^[a-z0-9-]{1,50}$/.test(methodId) ? methodId : '',
  };
}

// The shopper explicitly requests this one email. Store no address in the
// basket snapshot. The send window is enforced by a unique database index.
router.post('/save-basket', saveLimit, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const email = stringValue(req.body?.email).trim().toLowerCase();
  const items = basketLines(req.body?.items);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !items) {
    return res.status(400).json({ error: 'Enter a valid email and add available items to your basket.' });
  }
  if (!process.env.JWT_SECRET) return res.status(503).json({ error: 'Basket email is temporarily unavailable.' });
  try {
    const priced = await validateBasketItems(items);
    if (priced.error) return res.status(priced.status).json(priced.error);

    const token = randomBytes(32).toString('base64url');
    const _id = tokenHash(token);
    const now = Date.now();
    const recipientWindow = createHmac('sha256', process.env.JWT_SECRET)
      .update(email + '/' + Math.floor(now / SEND_WINDOW_MS)).digest('hex');
    await SavedBasket.init();
    await SavedBasket.create({
      _id, recipientWindow, delivery: savedDelivery(req.body?.delivery),
      items: priced.validatedItems.map(item => ({ ...item, productId: item.productId || undefined, bundleId: item.bundleId || undefined })),
      expiresAt: new Date(now + WEEK_MS),
    });
    const locale = validLocale(req.body?.locale);
    const link = siteUrl((locale === 'en' ? '' : '/' + locale) + '/restore-basket#' + token);
    const sent = await sendSavedBasket({ email, link, locale, basketId: _id });
    if (!sent) {
      await SavedBasket.deleteOne({ _id });
      return res.status(503).json({ error: 'Basket email is temporarily unavailable.' });
    }
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 11000) return res.status(429).json({ error: 'A basket email was already requested. Try again in a few minutes.' });
    console.error('[saved-basket] request failed:', err.code || err.name);
    res.status(503).json({ error: 'Basket email is temporarily unavailable.' });
  }
});

// The fragment is never sent in the URL. A read-only POST keeps the secret
// out of access logs and lets the same link work after previews or reloads.
router.post('/restore-basket', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const token = stringValue(req.body?.token);
  if (!TOKEN.test(token)) return res.status(404).json({ error: 'This basket link is invalid or expired.' });
  try {
    const snapshot = await SavedBasket.findOne({ _id: tokenHash(token), expiresAt: { $gt: new Date() } })
      .select('items delivery -_id').lean();
    if (!snapshot) return res.status(404).json({ error: 'This basket link is invalid or expired.' });
    res.json(snapshot);
  } catch (err) {
    console.error('[saved-basket] restore failed:', err.code || err.name);
    res.status(503).json({ error: 'This basket could not be loaded. Try again.' });
  }
});

module.exports = router;
