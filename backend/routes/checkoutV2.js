const express = require('express');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const checkoutRouter = express.Router();
const webhookRouter = express.Router();
const crypto = require('crypto');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { chatgptLandingId } = require('../utils/chatgptAttribution');
const Cart = require('../models/Cart');
const Order = require('../models/Order');
const Visit = require('../models/Visit');
const Product = require('../models/Product');
const Bundle = require('../models/Bundle');
const Collection = require('../models/Collection');
const { normalise: normaliseCurrency, getRates, SUPPORTED: CURRENCIES } = require('../services/exchangeRates');

// Every active collection that is on sale, as id -> discountPercent.
//
// Loaded ONCE per priced order. This used to be a Collection.find() per cart
// LINE, awaited inside the item loop — a five-item basket meant five sequential
// round trips, on the two endpoints that sit directly in front of the customer's
// "Continue to payment". A boutique has a handful of collections, so fetching all
// the discounted ones costs one query regardless of basket size.
async function discountedCollectionMap() {
  const cols = await Collection.find({ status: 'active', discountPercent: { $gt: 0 } })
    .select('_id discountPercent').lean().catch(() => []);
  return new Map(cols.map(c => [String(c._id), c.discountPercent || 0]));
}

// The biggest discount a product qualifies for (a product can sit in several
// collections; the customer gets the best). 0 if none. Pure, so the rule that
// picks the best sale is testable without a database.
function bestCollectionDiscount(collectionIds, pctById) {
  if (!Array.isArray(collectionIds) || collectionIds.length === 0) return 0;
  return collectionIds.reduce((max, id) => Math.max(max, pctById.get(String(id)) || 0), 0);
}

// Stripe caps each metadata VALUE at 500 chars. The order line-items are
// serialised into metadata so the webhook can rebuild the order on the
// no-session (direct-items) checkout path — but a larger cart's JSON blows past
// 500 chars and Stripe rejects the whole PaymentIntent (a 4-item "shop the set"
// is ~590 chars). Split the JSON across numbered keys (items, items1, items2, …)
// and reassemble on read. Stays well under Stripe's 50-key limit for any real
// cart.
const META_ITEMS_CHUNK = 480;
function packItems(metadata, itemsArray) {
  const str = JSON.stringify(itemsArray || []);
  if (str.length <= META_ITEMS_CHUNK) { metadata.items = str; return; }
  for (let i = 0, k = 0; i < str.length; i += META_ITEMS_CHUNK, k++) {
    metadata[k === 0 ? 'items' : `items${k}`] = str.slice(i, i + META_ITEMS_CHUNK);
  }
}
function unpackItems(meta) {
  if (!meta || meta.items === undefined) return [];
  let str = meta.items || '';
  for (let k = 1; meta[`items${k}`] !== undefined; k++) str += meta[`items${k}`];
  try { return JSON.parse(str || '[]'); } catch { return []; }
}

function parseQuantity(value) {
  const quantity = Number(value);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 99 ? quantity : null;
}
const Expense = require('../models/Expense');
const Customer = require('../models/Customer');
const { getDeliveryOptions, getTierForCountry, loadShippingOverrides } = require('../services/shipping');
const { countryCode } = require('../config/deliveryCountries');
const { validateDiscount, redeemDiscount } = require('../services/discounts');
const { decrementStockForOrder, basketChecker } = require('../services/inventory');
const { calculateTax } = require('../services/tax');
const { computeTotals } = require('../services/orderTotals');
const { sendOrderConfirmation, sendAdminOrderNotification } = require('../services/email');

// 20 intent operations per 5 minutes per IP. Generous enough for normal
// browsing (edit address, change shipping, retry on network error) while
// blocking abuse and price-probing.
const checkoutRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 20,
  message: { error: 'Too many checkout attempts. Please wait a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV !== 'production',
});

// ── Meta Conversions API ─────────────────────────────────────────────────────
// Fires server-side Purchase event after payment confirmation.
// Deduplicated with client-side fbq('track','Purchase') using matching event_id.
async function fireMetaCapi({ order, eventId }) {
  const pixelId = process.env.META_PIXEL_ID;
  const token   = process.env.META_CONVERSIONS_API_TOKEN;
  if (!pixelId || !token) return; // silently skip if not configured

  try {
    const userData = {};
    if (order.customerEmail) {
      userData.em = [crypto.createHash('sha256').update(order.customerEmail.trim().toLowerCase()).digest('hex')];
    }
    if (order.customerPhone) {
      const phone = order.customerPhone.replace(/[^0-9]/g, '');
      if (phone) userData.ph = [crypto.createHash('sha256').update(phone).digest('hex')];
    }
    if (order.shippingAddress?.country) {
      userData.country = [crypto.createHash('sha256').update(order.shippingAddress.country.toLowerCase()).digest('hex')];
    }

    const payload = {
      data: [{
        event_name:       'Purchase',
        event_time:       Math.floor(Date.now() / 1000),
        event_id:         eventId,
        action_source:    'website',
        user_data:        userData,
        custom_data: {
          currency:  'EUR',
          value:     order.total,
          contents:  (order.items || []).map(i => ({ id: String(i.productId), quantity: i.quantity })),
          content_type: 'product',
        },
      }],
    };

    const url = `https://graph.facebook.com/v18.0/${pixelId}/events?access_token=${token}`;
    await Promise.race([
      fetch(url, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('CAPI timeout')), 3000)),
    ]);
  } catch (err) {
    console.error('[CAPI] Purchase event failed:', err.message);
  }
}

// ── Pinterest Conversions API ────────────────────────────────────────────────
// Fires a server-side 'checkout' event after payment. Ad-block-proof, and
// deduplicated with the client-side pintrk('track','checkout',{event_id}) via
// the shared Stripe payment-intent id. Silently skips if no token configured.
async function firePinterestCapi({ order, eventId }) {
  const adAccountId = process.env.PINTEREST_AD_ACCOUNT_ID || '549770507607';
  const token = process.env.PINTEREST_CONVERSION_TOKEN;
  if (!token) return;

  try {
    const hash = v => crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex');
    const userData = {};
    if (order.customerEmail) userData.em = [hash(order.customerEmail)];
    if (order.customerPhone) {
      const phone = order.customerPhone.replace(/[^0-9]/g, '');
      if (phone) userData.ph = [hash(phone)];
    }
    // Pinterest rejects an event with no user identifier — skip rather than send
    // something that 400s.
    if (!Object.keys(userData).length) return;

    const payload = {
      data: [{
        event_name:    'checkout',
        action_source: 'web',
        event_time:    Math.floor(Date.now() / 1000),
        event_id:      eventId,
        user_data:     userData,
        custom_data: {
          currency:    'EUR',
          value:       Number(order.total || 0).toFixed(2),
          content_ids: (order.items || []).map(i => String(i.productId)).filter(id => id && id !== 'undefined'),
          num_items:   (order.items || []).reduce((n, i) => n + (i.quantity || 1), 0),
        },
      }],
    };

    const url = `https://api.pinterest.com/v5/ad_accounts/${adAccountId}/events`;
    await Promise.race([
      fetch(url, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body:    JSON.stringify(payload),
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Pinterest CAPI timeout')), 3000)),
    ]);
  } catch (err) {
    console.error('[Pinterest CAPI] checkout event failed:', err.message);
  }
}

// POST /api/v2/checkout/create-intent

// ── Pricing, extracted ────────────────────────────────────────────────────────
// Validates the cart against live DB prices and computes the order summary.
// Shared by /quote (summary only) and /create-intent (summary + Stripe intent),
// so the two can never drift — the totals a customer is shown are produced by
// exactly the code that prices the charge.
//
// Returns { status, error } for a rejection, otherwise the priced order. Callers
// map that to an HTTP response.
function shippingSnapshot(shipping) {
  const { id, label, tracked, deliveryMin, deliveryMax } = shipping;
  return JSON.stringify({ id, label, tracked, deliveryMin, deliveryMax });
}

function previousShipping(meta) {
  try {
    const service = JSON.parse(meta?.shippingService || 'null');
    return service && typeof service.id === 'string' && typeof service.label === 'string' ? service : null;
  } catch {
    return null;
  }
}

function shippingAvailable(country, methodId) {
  const options = getDeliveryOptions(country, 0);
  return methodId === undefined || methodId === '' ? options.length > 0 : options.some(option => option.id === methodId);
}

function shownShipping(shipping, toCur) {
  return { ...shipping, cost: toCur(shipping.cost) };
}

async function validateBasketItems(sourceItems) {
    if (!Array.isArray(sourceItems) || sourceItems.length === 0) {
      return { status: 400, error: { error: 'Cart is empty' } };
    }

    // Re-validate all items against live DB prices. Two shapes are accepted:
    //   product line — { productId, colour?, size?, quantity }
    //   bundle line  — { bundleId, quantity, includedProducts? }
    // The client never sets the price; we always recompute from the DB so a
    // tampered cart can't underpay.
    const validatedItems = [];
    let collectionDiscountAmount = 0; // order-level sale from any discounted collections

    // One checker for the whole basket — it remembers what earlier lines have
    // already claimed, so a quantity split across two lines can't slip past a
    // per-line check. See services/inventory.js.
    const checkStock = basketChecker();
    // One query for the whole basket, before the loop — see discountedCollectionMap.
    const saleByCollection = await discountedCollectionMap();
    for (const item of sourceItems) {
      // Quantity is the one client value we act on — guard it before it reaches
      // any price arithmetic. A negative/fractional/huge qty would otherwise
      // skew the charged total (negative qty lowers it).
      const quantity = parseQuantity(item.quantity);
      if (quantity === null) {
        return { status: 400, error: { error: `Invalid quantity for "${item.name || 'item'}"` } };
      }
      if (item.bundleId) {
        const bundle = await Bundle.findOne({
          _id: item.bundleId,
          status: 'active',
        // variants + totalStock so the children can be availability-checked.
        // They are decremented on sale like any other line and were never
        // checked, so a bundle could be sold with its contents out of stock.
        }).populate({ path: 'products.productId', select: 'name price status variants totalStock' });
        if (!bundle) {
          return { status: 400, error: {
            error: `"${item.name || 'Bundle'}" is no longer available`,
            // Structured so checkout can offer to remove this exact line rather
            // than leaving the customer at a dead end with a message and no
            // action. Matching on the message text would be fragile.
            unavailable: { bundleId: String(item.bundleId || ''), name: item.name || 'Bundle' },
          } };
        }
        const children = (bundle.products || []).map(p => p.productId).filter(Boolean);
        if (children.length === 0) {
          return { status: 400, error: { error: `Bundle "${bundle.name}" has no products` } };
        }
        // Every child, at the units this bundle line needs of it. One of each:
        // bundleProductSchema has no quantity field, which is also why
        // includedProducts below is built with quantity 1.
        for (const child of children) {
          const childErr = checkStock(child, { quantity });
          if (childErr) {
            return { status: 409, error: {
              error: `${childErr} — needed for "${bundle.name}"`,
              unavailable: { bundleId: String(item.bundleId || ''), name: item.name || bundle.name },
            } };
          }
        }
        const pricing = Bundle.computePricing(children, bundle.discountPercent);
        validatedItems.push({
          productId: null,
          bundleId: bundle._id,
          includedProducts: children.map(c => ({ productId: c._id, name: c.name, quantity: 1 })),
          name: bundle.name,
          price: pricing.bundlePrice, // authoritative bundle price from DB
          image: bundle.heroImage?.url,
          colour: '',
          size: '',
          quantity,
        });
      } else {
        const productId = item.productId || item._id;
        const product = await Product.findOne({
          _id: productId,
          status: { $in: ['active', 'sold_out'] },
        }).lean();
        if (!product) {
          return { status: 400, error: {
            error: `"${item.name || 'Product'}" is no longer available`,
            unavailable: { productId: String(item.productId || item._id || ''), name: item.name, colour: item.colour || '', size: item.size || '' },
          } };
        }
        // Don't sell sold-out items, and don't sell more than a variant has.
        const availErr = checkStock(product, { colour: item.colour, size: item.size, quantity });
        if (availErr) {
          return { status: 409, error: {
            error: availErr,
            unavailable: { productId: String(item.productId || item._id || ''), name: item.name, colour: item.colour || '', size: item.size || '' },
          } };
        }
        validatedItems.push({
          productId: product._id,
          bundleId: null,
          name: product.name,
          price: product.price, // authoritative price from DB
          image: product.image || product.images?.[0]?.url,
          colour: item.colour || '',
          size: item.size || '',
          quantity,
        });
        // Tally any collection-wide sale as an ORDER-LEVEL discount (line items
        // stay at full price, so order records remain consistent).
        const colPct = bestCollectionDiscount(product.collections, saleByCollection);
        if (colPct > 0) collectionDiscountAmount += product.price * quantity * (colPct / 100);
      }
    }
    collectionDiscountAmount = Math.round(collectionDiscountAmount * 100) / 100;

    return { validatedItems, collectionDiscountAmount };
}

async function priceOrder(body) {
    const { sessionId, shippingCountry, shippingMethodId, discountCode: incomingCode, email } = body;
    let cart = null;
    let sourceItems = body.items; // direct items path

    if (sessionId) {
      cart = await Cart.findOne({ sessionId });
      if (cart && cart.items.length > 0) {
        sourceItems = cart.items;
      }
    }

    const validated = await validateBasketItems(sourceItems);
    if (validated.error) return validated;
    const { validatedItems, collectionDiscountAmount } = validated;
    const subtotal = validatedItems.reduce((s, i) => s + i.price * i.quantity, 0);
    const country = countryCode(shippingCountry || cart?.shippingCountry || 'IE');

    // Re-validate discount if present
    let discountCode = null;
    let discountAmount = 0;
    let discountError = null;
    const codeToTry = incomingCode || cart?.discountCode;
    if (codeToTry) {
      // Pass the email so a single-use-per-customer code can't be reused — the
      // per-customer check is skipped when the email is unknown.
      const dr = await validateDiscount(codeToTry, subtotal, email || cart?.email);
      if (dr.valid) {
        discountCode = dr.code;
        discountAmount = dr.discountAmount;
      } else {
        discountError = dr.error || 'This code could not be applied.';
      }
    }

    // The arithmetic — sale-vs-code, the non-negative clamp, shipping on the
    // discounted subtotal, and tax reported but not charged — lives in
    // services/orderTotals.js so it can be tested without a database. Same
    // operations in the same order; this is where the numbers shown and the
    // numbers charged are decided, so it is the one part that must be pinned.
    await loadShippingOverrides();
    if (!shippingAvailable(country, shippingMethodId)) return { status: 409, error: { error: 'This delivery country or service is no longer available. Choose another option.' } };
    const totals = computeTotals({
      subtotal, collectionDiscountAmount, discountCode, discountAmount, country, shippingMethodId,
    });
    // The sale can win and drop the code, so these two are reassigned from the
    // result rather than kept as computed above.
    discountCode = totals.discountCode;
    discountAmount = totals.discountAmount;
    const { discountedSubtotal, shipping, tax, total } = totals;

    // Multi-currency: charge in the shopper's currency. EUR stays canonical for
    // the order + all reporting; we convert ONLY the Stripe charge and the
    // returned summary. EUR (the default) is a no-op at rate 1, so that path is
    // byte-for-byte unchanged.
    const dispCurrency = normaliseCurrency(body.currency);
    const fxRate = (await getRates())[dispCurrency] || 1;
    const toCur = (eur) => Math.round((Number(eur) || 0) * fxRate * 100) / 100;

  return {
    validatedItems, subtotal, country, cart, sessionId,
    discountCode, discountAmount, discountError, collectionDiscountAmount,
    shipping, shippingOptions: getDeliveryOptions(country, discountedSubtotal), discountedSubtotal, tax, total, dispCurrency, fxRate, toCur,
  };
}

// Shape returned to the storefront. Built in ONE place so /quote and
// /create-intent describe the money identically.
function orderSummaryOf(p) {
  const { toCur } = p;
  return {
    items: p.validatedItems.map(i => ({ ...i, price: toCur(i.price) })),
    subtotal: toCur(p.subtotal),
    discountCode: p.discountCode,
    discountAmount: toCur(p.discountAmount),
    discountError: p.discountError,
    shipping: shownShipping(p.shipping, toCur),
    shippingOptions: p.shippingOptions.map(option => shownShipping(option, toCur)),
    shippingCountry: p.country,
    freeDeliveryRemaining: p.shipping.freeThreshold === null ? null : toCur(Math.max(0, p.shipping.freeThreshold - p.discountedSubtotal)),
    freeDeliveryThreshold: p.shipping.freeThreshold === null ? null : toCur(p.shipping.freeThreshold),
    tax: toCur(p.tax),
    total: toCur(p.total),
    currency: p.dispCurrency,
    currencySymbol: CURRENCIES[p.dispCurrency].symbol,
  };
}

// POST /api/v2/checkout/quote — order summary with NO Stripe intent.
// The checkout page calls this on load so the customer sees real, validated
// totals immediately. Creating a PaymentIntent here instead is what filled
// Stripe with "Incomplete" records for everyone who merely opened the page.
const quoteRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 60,
  message: { error: 'Too many delivery estimates. Please wait a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV !== 'production',
});
checkoutRouter.post('/quote', quoteRateLimit, async (req, res) => {
  try {
    const priced = await priceOrder(req.body);
    if (priced.error) return res.status(priced.status).json(priced.error);
    res.json({ orderSummary: orderSummaryOf(priced) });
  } catch (err) {
    console.error('[checkoutV2] quote error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

checkoutRouter.post('/create-intent', checkoutRateLimit, async (req, res) => {
  try {
    const priced = await priceOrder(req.body);
    if (priced.error) return res.status(priced.status).json(priced.error);
    const {
      validatedItems, subtotal, country, sessionId,
      discountCode, discountAmount, collectionDiscountAmount, shipping, total,
      dispCurrency, fxRate, toCur,
    } = priced;
    const { attribution, email } = req.body;

    // Create Stripe PaymentIntent (amount in the charge currency's minor units)
    const intentParams = {
      amount: Math.round(toCur(total) * 100),
      currency: CURRENCIES[dispCurrency].stripe,
      metadata: {
        sessionId: sessionId || '',
        // Reporting only: must never select a different server-side cart.
        browserSessionId: typeof req.body.browserSessionId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(req.body.browserSessionId) ? req.body.browserSessionId : '',
        discountCode: discountCode || '',
        discountAmount: String(discountAmount),
        collectionDiscountAmount: String(collectionDiscountAmount),
        shippingCost: String(shipping.cost),
        shippingCountry: country,
        shippingService: shippingSnapshot(shipping),
        subtotal: String(subtotal),
        // EUR amounts above stay canonical; these record the charge currency.
        displayCurrency: dispCurrency,
        exchangeRate: String(fxRate),
        // items are serialised separately via packItems() below — the webhook
        // reconstructs the order from them when there's no Cart doc (the
        // direct-items checkout path sends no sessionId). includedProducts is
        // omitted from the JSON; a bundle's children are re-fetched from the DB.
        utm_source:    attribution?.source   ?? 'direct',
        utm_medium:    attribution?.medium   ?? 'none',
        utm_campaign:  attribution?.campaign ?? 'none',
        referrer:      attribution?.referrer ?? '',
        landing_page:  attribution?.landingPage ?? '',
        locale: ['en', 'de', 'fr', 'it', 'es'].includes(req.body.locale) ? req.body.locale : '',
        customerEmail: email || '',
      },
      description: `SILKILINEN order — ${validatedItems.length} item(s)`,
    };
    // Chunk the line-items across metadata keys so a large cart can't exceed
    // Stripe's 500-char-per-value cap (which 500'd the whole checkout).
    packItems(intentParams.metadata, validatedItems.map(i => ({
      productId: i.productId ? String(i.productId) : null,
      bundleId: i.bundleId ? String(i.bundleId) : null,
      name: i.name,
      price: i.price,
      colour: i.colour,
      size: i.size,
      quantity: i.quantity,
      includedProducts: (i.includedProducts || []).map(c => ({
        productId: String(c.productId),
        name: c.name,
        quantity: c.quantity || 1,
      })),
    })));
    const landingId = chatgptLandingId(attribution?.landingId);
    if (landingId && intentParams.metadata.browserSessionId && Object.keys(intentParams.metadata).length < 50) {
      intentParams.metadata.analytics_landing_id = landingId;
    }
    if (email) intentParams.receipt_email = email;
    const intent = await stripe.paymentIntents.create(intentParams);

    // Remember the email on the cart so abandoned-cart recovery can reach the
    // shopper if they don't complete. Fire-and-forget; never blocks checkout.
    if (email && sessionId) {
      Cart.updateOne({ sessionId }, { $set: { email: String(email).toLowerCase().trim() } }).catch(() => {});
    }

    res.json({
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      orderSummary: orderSummaryOf(priced),
    });
  } catch (err) {
    console.error('[checkoutV2] create-intent error:', err.message);
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/v2/checkout/update-intent
// Updates an existing PaymentIntent's amount when country or discount changes.
// Keeps the same clientSecret so the mounted Elements context is preserved.
checkoutRouter.post('/update-intent', checkoutRateLimit, async (req, res) => {
  try {
    const { paymentIntentId, clientSecret, shippingCountry, shippingMethodId, discountCode, email } = req.body;
    if (!paymentIntentId || !clientSecret) {
      return res.status(400).json({ error: 'paymentIntentId and clientSecret required' });
    }

    const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
    // Ownership check: the client_secret is held only by the shopper paying this
    // intent, so it proves the caller created it. Without this, anyone who
    // observes a PaymentIntent id (e.g. via the /success redirect URL leaking to
    // third-party tags) could tamper with another shopper's amount/discount.
    // Mirrors the same guard on GET /confirmation below.
    if (!intent || intent.client_secret !== String(clientSecret)) {
      return res.status(403).json({ error: 'Not authorised' });
    }
    // Only an intent still awaiting payment may be re-priced; never mutate one
    // that's already confirming or succeeded.
    const editable = ['requires_payment_method', 'requires_confirmation', 'requires_action'];
    if (!editable.includes(intent.status)) {
      return res.status(409).json({ error: 'This payment can no longer be modified.' });
    }
    const meta = intent.metadata || {};

    const items = unpackItems(meta);

    const subtotal = meta.subtotal ? parseFloat(meta.subtotal) : items.reduce((s, i) => s + i.price * i.quantity, 0);
    const country = countryCode(shippingCountry || meta.shippingCountry || 'IE');
    const serviceId = shippingMethodId ?? (country === meta.shippingCountry ? previousShipping(meta)?.id : undefined);

    let discountCodeResult = null;
    let discountAmount = 0;
    let discountError = null;
    // discountCode === '' means "remove"; undefined means "keep existing"
    const codeToTry = discountCode !== undefined ? discountCode : (meta.discountCode || '');
    const knownEmail = email || meta.customerEmail || undefined;
    if (codeToTry) {
      const dr = await validateDiscount(codeToTry, subtotal, knownEmail);
      if (dr.valid) {
        discountCodeResult = dr.code;
        discountAmount = dr.discountAmount;
      } else {
        // Surface the specific reason so the checkout UI can tell the
        // customer WHY (expired vs already used vs min order vs unknown).
        // Falls back to a generic for safety.
        discountError = dr.error || 'This code could not be applied.';
      }
    }

    // Same arithmetic as priceOrder, through the same owner. This block used to
    // be a hand-copied second implementation — sale-vs-code, the clamp, shipping
    // on the discounted subtotal — so any change to the rules had to be made
    // twice, and the totals SHOWN at quote could silently stop matching the
    // totals CHARGED here. That is the one drift this file cannot afford.
    const collectionDiscountAmount = meta.collectionDiscountAmount ? parseFloat(meta.collectionDiscountAmount) : 0;
    await loadShippingOverrides();
    if (!shippingAvailable(country, serviceId)) return res.status(409).json({ error: 'This delivery country or service is no longer available. Choose another option.' });
    const totals = computeTotals({
      subtotal, collectionDiscountAmount, discountCode: discountCodeResult, discountAmount, country, shippingMethodId: serviceId,
    });
    discountCodeResult = totals.discountCode;
    discountAmount = totals.discountAmount;
    const { discountedSubtotal, tax, total } = totals;
    const ship = totals.shipping;

    // Charge currency is fixed for the life of the intent — reuse the rate
    // stored at creation so the amount can't drift if market rates move.
    const dispCurrency = normaliseCurrency(meta.displayCurrency);
    const fxRate = parseFloat(meta.exchangeRate) || 1;
    const toCur = (eur) => Math.round((Number(eur) || 0) * fxRate * 100) / 100;

    const updatePayload = {
      amount: Math.round(toCur(total) * 100),
      metadata: {
        ...meta,
        shippingCountry: country,
        shippingCost: String(ship.cost),
        shippingService: shippingSnapshot(ship),
        discountCode: discountCodeResult || '',
        discountAmount: String(discountAmount),
      },
    };
    if (email !== undefined) {
      updatePayload.receipt_email = email || null;
      updatePayload.metadata.customerEmail = email || '';
    }
    await stripe.paymentIntents.update(paymentIntentId, updatePayload);

    // Keep the cart's recovery email current as the shopper edits checkout.
    if (email && meta.sessionId) {
      Cart.updateOne({ sessionId: meta.sessionId }, { $set: { email: String(email).toLowerCase().trim() } }).catch(() => {});
    }

    res.json({
      orderSummary: {
        items: items.map(i => ({ ...i, price: toCur(i.price) })),
        subtotal: toCur(subtotal),
        discountCode: discountCodeResult,
        discountAmount: toCur(discountAmount),
        discountError,
        shipping: shownShipping(ship, toCur),
        shippingOptions: getDeliveryOptions(country, discountedSubtotal).map(option => shownShipping(option, toCur)),
        shippingCountry: country,
        tax: toCur(tax),
        total: toCur(total),
        currency: dispCurrency,
        currencySymbol: CURRENCIES[dispCurrency].symbol,
      },
    });
  } catch (err) {
    console.error('[checkoutV2] update-intent error:', err.message);
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/v2/checkout/confirmation
// Minimal order summary for the post-purchase success page — feeds the
// Google Customer Reviews opt-in (order id, email, delivery country,
// estimated delivery date). Reads straight from the PaymentIntent so it
// works immediately on redirect, before the webhook has created the Order.
//
// Authorisation is the Stripe client_secret, which only the buyer who just
// paid holds (Stripe puts it in the success-page URL). Without a matching
// secret this returns 403, so it can't be used to enumerate other
// customers' email/country by guessing pi_ ids.
async function confirmOrder(req, res) {
  res.set('Cache-Control', 'no-store');
  try {
    const input = req.method === 'POST' ? req.body : req.query;
    const paymentIntentId = input?.payment_intent;
    const clientSecret = input?.client_secret;
    if (typeof paymentIntentId !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(paymentIntentId) || typeof clientSecret !== 'string' || clientSecret.length > 500) {
      return res.status(400).json({ error: 'Valid payment_intent and client_secret required' });
    }

    const intent = await stripe.paymentIntents.retrieve(String(paymentIntentId));
    if (!intent || intent.client_secret !== String(clientSecret)) {
      return res.status(403).json({ error: 'Not authorised' });
    }
    if (intent.status !== 'succeeded') {
      return res.status(409).json({ error: 'Payment not completed' });
    }

    const country = intent.shipping?.address?.country || intent.metadata?.shippingCountry || 'IE';
    const email = intent.receipt_email || intent.metadata?.customerEmail || '';

    // Estimate the delivery date conservatively (handling + the tier's
    // upper transit bound) so Google doesn't email the review survey before
    // the parcel could realistically have arrived.
    const tier = getTierForCountry(country);
    const transitMax = previousShipping(intent.metadata)?.deliveryMax ?? tier?.deliveryMax ?? 21;
    const HANDLING_DAYS = 2;
    const created = new Date((intent.created || Math.floor(Date.now() / 1000)) * 1000);
    const eta = new Date(created.getTime() + (HANDLING_DAYS + transitMax) * 24 * 60 * 60 * 1000);
    const estimatedDeliveryDate = eta.toISOString().slice(0, 10); // YYYY-MM-DD

    res.json({ orderId: intent.id, email, country, estimatedDeliveryDate, value: intent.amount / 100, currency: (intent.currency || 'eur').toUpperCase() });
  } catch (err) {
    console.error('[checkoutV2] confirmation error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
}
// POST keeps receipt credentials out of request URLs and proxy access logs.
// GET stays temporarily compatible with the previously deployed storefront.
checkoutRouter.post('/confirmation', checkoutRateLimit, confirmOrder);
checkoutRouter.get('/confirmation', checkoutRateLimit, confirmOrder);

// POST /api/webhook (mounted at root in server.js — must be before express.json())
webhookRouter.post('/', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('[webhook] signature verification failed:', err.message);
    return res.status(400).json({ error: 'Invalid signature' });
  }

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object;
    const meta = intent.metadata || {};

    try {
      // Guard against duplicate webhooks
      const existing = await Order.findOne({ stripePaymentIntentId: intent.id });
      if (existing) {
        // Self-heal: if the buyer's confirmation never sent on the first
        // delivery (transient Resend error, or a crash between commit and
        // email), this redelivery re-sends it. Stripe retries for ~3 days, so
        // a paid customer isn't left without a confirmation.
        if (!existing.confirmationEmailSentAt) {
          const sent = await sendOrderConfirmation(existing).catch(() => false);
          if (sent) await Order.updateOne({ _id: existing._id }, { $set: { confirmationEmailSentAt: new Date() } }).catch(() => {});
        }
        return res.json({ received: true });
      }

      const sessionId = meta.sessionId;
      const browserSessionId = meta.browserSessionId || sessionId;
      const [cart, visit] = await Promise.all([
        sessionId ? Cart.findOne({ sessionId }) : Promise.resolve(null),
        // Optional attribution must never prevent a paid order from being saved.
        browserSessionId ? Visit.findOne({ sessionId: browserSessionId }).sort({ createdAt: -1 }).maxTimeMS(1500).lean().catch(() => null) : Promise.resolve(null),
      ]);

      // Generate a readable order number: SL-YYYYMM-XXXXXX
      const now = new Date();
      const prefix = `SL-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
      const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
      const orderNumber = `${prefix}-${rand}`;

      // Use cart items if available; fall back to items serialised in metadata.
      // Bundle lines carry bundleId + includedProducts when they come from the
      // Cart doc; the metadata-fallback path only carries bundleId (children
      // are re-fetched on-demand if Finance / fulfilment needs them).
      let items = [];
      if (cart && cart.items.length > 0) {
        items = cart.items.map(i => ({
          productId: i.productId || null,
          bundleId: i.bundleId || null,
          includedProducts: (i.includedProducts || []).map(c => ({
            productId: c.productId,
            name: c.name,
            quantity: c.quantity || 1,
          })),
          name: i.name,
          image: i.image,
          price: i.price,
          colour: i.colour,
          size: i.size,
          quantity: i.quantity,
        }));
      } else {
        items = unpackItems(meta);
      }

      // Snapshot COGS from product costing data at time of sale. Bundle
      // lines have productId=null + an includedProducts array — their unit
      // cost is the sum of the member products' costs. Collect every product
      // id involved (direct lines AND bundle children) so a single query
      // builds the cost map.
      let cogsTotal = null;
      const directIds = items.map(i => i.productId).filter(Boolean);
      const childIds  = items.flatMap(i => (i.includedProducts || []).map(c => c.productId)).filter(Boolean);
      const allProductIds = [...new Set([...directIds, ...childIds].map(String))];
      if (allProductIds.length > 0) {
        const products = await Product.find({ _id: { $in: allProductIds } }).select('costing').lean();
        const costMap = {};
        for (const p of products) {
          costMap[String(p._id)] = p.costing?.totalUnitCost ?? null;
        }
        let allHaveCost = true;
        let sum = 0;
        for (const item of items) {
          let unitCost = null;
          if (item.bundleId) {
            // Bundle unit cost = sum of member-product costs. If ANY member
            // lacks costing data, the whole bundle's cost is unknown.
            let bundleCost = 0;
            let bundleComplete = (item.includedProducts || []).length > 0;
            for (const child of (item.includedProducts || [])) {
              const c = costMap[String(child.productId)] ?? null;
              if (c === null) { bundleComplete = false; break; }
              bundleCost += c * (child.quantity || 1);
            }
            unitCost = bundleComplete ? bundleCost : null;
          } else {
            unitCost = costMap[String(item.productId)] ?? null;
          }
          if (unitCost === null) { allHaveCost = false; break; }
          sum += unitCost * (item.quantity || 1);
        }
        cogsTotal = allHaveCost ? sum : null;
      }

      const subtotal = meta.subtotal ? parseFloat(meta.subtotal) : items.reduce((s, i) => s + i.price * i.quantity, 0);
      const discountCode = meta.discountCode || null;
      const discountAmount = meta.discountAmount ? parseFloat(meta.discountAmount) : (discountCode && cart ? (cart.discountAmount || 0) : 0);
      const country = meta.shippingCountry || 'IE';
      // Third copy of the same arithmetic, now through the one owner. The
      // metadata still WINS where present: it records what was actually charged,
      // and this order document is the financial record — it must describe the
      // charge, not a fresh opinion about what the charge should have been. The
      // computed values are the fallback for an intent whose metadata is thin.
      // (`Math.max(0, subtotal - discountAmount)` appeared three times in these
      // four lines, and calculateShipping was called twice for one answer.)
      const fallback = computeTotals({ subtotal, discountCode, discountAmount, country });
      const shippingCost = meta.shippingCost ? parseFloat(meta.shippingCost) : fallback.shipping.cost;
      const shipping = previousShipping(meta);
      const shippingLabel = shipping?.label || getTierForCountry(country)?.label || fallback.shipping.label;
      // Order economics stay EUR-canonical (so all reporting stays single-currency);
      // record the charge currency + the amount actually charged separately.
      const total = fallback.discountedSubtotal + shippingCost;
      const displayCurrency = normaliseCurrency(meta.displayCurrency);
      const exchangeRate = parseFloat(meta.exchangeRate) || 1;
      const chargedTotal = intent.amount / 100;

      const stripeShipping = intent.shipping;
      const customerEmail = intent.receipt_email || intent.metadata?.customerEmail || null;

      const orderDoc = {
        stripePaymentIntentId: intent.id,
        stripeChargeId: intent.latest_charge,
        orderNumber,
        customerEmail,
        customerName: stripeShipping?.name,
        customerPhone: stripeShipping?.phone,
        shippingAddress: stripeShipping ? {
          name:       stripeShipping.name,
          phone:      stripeShipping.phone,
          line1:      stripeShipping.address?.line1,
          line2:      stripeShipping.address?.line2,
          city:       stripeShipping.address?.city,
          state:      stripeShipping.address?.state,
          postalCode: stripeShipping.address?.postal_code,
          country:    stripeShipping.address?.country,
        } : undefined,
        items,
        subtotal,
        discountCode: discountCode || undefined,
        discountAmount,
        total,
        displayCurrency,
        exchangeRate,
        chargedTotal,
        shippingCost: shippingCost,
        shippingMethod: shippingLabel,
        shippingMethodId: shipping?.id,
        shippingTracked: shipping?.tracked ?? undefined,
        shippingDeliveryMin: shipping?.deliveryMin,
        shippingDeliveryMax: shipping?.deliveryMax,
        status: 'paid',
        browserSessionId,
        locale: ['en', 'de', 'fr', 'it', 'es'].includes(meta.locale) ? meta.locale : undefined,
        costs: { cogs: cogsTotal },
        attribution: {
          source:      meta.utm_source   || 'direct',
          medium:      meta.utm_medium   || 'none',
          campaign:    meta.utm_campaign || 'none',
          referrer:    meta.referrer     || '',
          landingPage: meta.landing_page || '',
          landingId:   chatgptLandingId(meta.analytics_landing_id),
        },
        utm: visit?.utm ? {
          source:   visit.utm.source,
          medium:   visit.utm.medium,
          campaign: visit.utm.campaign,
          term:     visit.utm.term,
          content:  visit.utm.content,
        } : undefined,
      };

      // Wrap Order create + discount redemption in a Mongo transaction.
      // Either both succeed or neither does; prevents the bug where an
      // order ships but the promo code's usage counter never increments,
      // letting a single-use code be redeemed twice.
      // Requires a replica set (Atlas free/shared/dedicated all qualify).
      const session = await mongoose.startSession();
      let order;
      try {
        await session.withTransaction(async () => {
          const created = await Order.create([orderDoc], { session });
          order = created[0];
          if (discountCode) {
            await redeemDiscount(discountCode, {
              orderId:       order._id,
              orderNumber:   order.orderNumber,
              customerEmail: order.customerEmail,
              discountAmount: order.discountAmount,
              session,
            });
          }
        });
      } finally {
        await session.endSession();
      }

      // Decrement stock AFTER the order is committed. Kept out of the
      // transaction on purpose: withTransaction may re-run its callback on a
      // transient error, which would double-decrement. The duplicate-order
      // guard above makes this webhook run once per order, so a single
      // post-commit pass is correct. Fail-soft — never lose a paid order to a
      // stock write.
      await decrementStockForOrder(items).catch(err => console.error('[inventory] post-order decrement:', err.message));

      // Fire Meta Conversions API server-side Purchase event.
      // fireMetaCapi has its own try/catch, but an unawaited async call
      // still produces unhandled rejections if the inner catch ever throws.
      fireMetaCapi({ order, eventId: `order-${orderNumber}` })
        .catch(err => console.error('[CAPI] unhandled:', err.message));

      // Fire Pinterest Conversions API server-side checkout event. event_id is
      // the Stripe payment-intent id, matching the client-side pintrk checkout
      // (success page) so Pinterest dedupes the browser + server events.
      firePinterestCapi({ order, eventId: intent.id })
        .catch(err => console.error('[Pinterest CAPI] unhandled:', err.message));

      // Clear cart
      if (cart) {
        await Cart.deleteOne({ _id: cart._id }).catch(() => {});
      }

      // Link every visit in this session to the order for source-conversion attribution
      if (browserSessionId) {
        Visit.updateMany({ sessionId: browserSessionId }, { convertedToOrder: order._id })
          .catch(err => console.error('[checkoutV2] visit attribution write failed:', err.message));
      }

      // Stamp the customer's first-touch acquisition source from this order's
      // attribution — but only if a Customer record exists (signed-up; guest
      // checkouts have no Customer to update) and the field isn't already set
      // (first order wins, so it reflects how we ACQUIRED them, not their
      // latest visit). Fire-and-forget; never blocks order completion.
      if (customerEmail) {
        Customer.findOneAndUpdate(
          {
            email: customerEmail,
            $or: [{ acquisitionSource: { $in: [null, ''] } }, { acquisitionSource: { $exists: false } }],
          },
          {
            $set: {
              acquisitionSource:   orderDoc.attribution.source,
              acquisitionMedium:   orderDoc.attribution.medium,
              acquisitionCampaign: orderDoc.attribution.campaign,
              acquisitionVisitId:  visit?._id || null,
              acquiredAt:          new Date(),
            },
          }
        ).catch(err => console.error('[checkoutV2] acquisitionSource write failed:', err.message));
      }

      const [confRes, adminRes] = await Promise.allSettled([
        sendOrderConfirmation(order),
        sendAdminOrderNotification(order),
      ]);
      if (adminRes.status === 'rejected') {
        console.error('[checkoutV2] admin order notification failed', order._id, adminRes.reason?.name);
      }
      // Stamp only when the confirmation actually sent, so a failed send is
      // retried by the next webhook redelivery (see the duplicate guard above).
      if (confRes.status === 'fulfilled' && confRes.value) {
        await Order.updateOne({ _id: order._id }, { $set: { confirmationEmailSentAt: new Date() } }).catch(() => {});
      }
    } catch (err) {
      console.error('[checkoutV2 webhook] order processing failed:', err.code || err.name);
      // Acknowledge only a saved order. A 2xx here used to permanently discard
      // failed order creation; Stripe retries a 5xx with the same event/intent.
      return res.status(500).json({ error: 'Order processing failed; retry required' });
    }
  }

  // Capture Stripe fee from the charge's balance_transaction
  if (event.type === 'charge.succeeded') {
    const charge = event.data.object;
    try {
      if (charge.balance_transaction) {
        const bt = await stripe.balanceTransactions.retrieve(charge.balance_transaction);
        const feeEur = bt.fee / 100; // fee is in cents
        await Order.findOneAndUpdate(
          { stripeChargeId: charge.id },
          { $set: { 'costs.stripeFee': feeEur } }
        );
      }
    } catch (err) {
      console.error('[webhook charge.succeeded] fee capture error:', err.message);
    }
  }

  res.json({ received: true });
});

// bestCollectionDiscount is exported for tests only: it decides which sale a
// product gets, which is money, and it was previously unreachable from a test
// because it did its own database call.
module.exports = { checkoutRouter, webhookRouter, bestCollectionDiscount, parseQuantity, packItems, unpackItems, validateBasketItems };
