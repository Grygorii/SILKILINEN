const express = require('express');
const router = express.Router();
router.param('id', (req, res, next, id) => {
  if (!/^[0-9a-fA-F]{24}$/.test(id)) return res.status(400).json({ error: 'Invalid order ID' });
  next();
});
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const Order = require('../models/Order');
const Product = require('../models/Product');
const Bundle = require('../models/Bundle');
const { syncAfterOrderChange } = require('../services/customerOrders');
const { escapeRegex } = require('../utils/customerIdentity');
const { PURCHASE_STATUSES, netOrderSpend } = require('../utils/customerOrderStats');
const { requireAuth } = require('../middleware/auth');
const { recordAudit } = require('../services/auditLog');
const {
  sendProcessingEmail,
  sendShippedEmail,
  sendCancelledEmail,
} = require('../services/email');

const { VALID_STATUSES, STATUS_TRANSITIONS } = require('../utils/orderStates');

const STATUS_EMAIL_FNS = {
  processing: sendProcessingEmail,
  shipped: sendShippedEmail,
  cancelled: sendCancelledEmail,
};

// GET /api/orders/stats — dashboard metrics
router.get('/stats', requireAuth, async function(req, res) {
  try {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const endOfLastMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);

    const [thisMonthOrders, lastMonthOrders, allPaidOrders, recentOrders] = await Promise.all([
      Order.find({ status: { $in: PURCHASE_STATUSES }, createdAt: { $gte: startOfMonth } }),
      Order.find({ status: { $in: PURCHASE_STATUSES }, createdAt: { $gte: startOfLastMonth, $lte: endOfLastMonth } }),
      Order.find({ status: { $in: PURCHASE_STATUSES } }),
      Order.find({ status: { $in: PURCHASE_STATUSES } }).sort({ createdAt: -1 }).limit(5),
    ]);

    const revenueThisMonth = thisMonthOrders.reduce((s, o) => s + netOrderSpend(o), 0);
    const revenueLastMonth = lastMonthOrders.reduce((s, o) => s + netOrderSpend(o), 0);
    const revenueChange = revenueLastMonth > 0
      ? ((revenueThisMonth - revenueLastMonth) / revenueLastMonth) * 100
      : null;

    const ordersThisMonth = thisMonthOrders.length;
    const ordersLastMonth = lastMonthOrders.length;
    const ordersChange = ordersLastMonth > 0
      ? ((ordersThisMonth - ordersLastMonth) / ordersLastMonth) * 100
      : null;

    const aov = allPaidOrders.length
      ? allPaidOrders.reduce((s, o) => s + netOrderSpend(o), 0) / allPaidOrders.length
      : 0;

    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);
    const last30Orders = allPaidOrders.filter(o => new Date(o.createdAt) >= thirtyDaysAgo);
    const dailyMap = {};
    for (let i = 0; i < 30; i++) {
      const d = new Date(thirtyDaysAgo);
      d.setDate(d.getDate() + i);
      dailyMap[d.toISOString().slice(0, 10)] = 0;
    }
    for (const o of last30Orders) {
      const day = new Date(o.createdAt).toISOString().slice(0, 10);
      if (dailyMap[day] !== undefined) dailyMap[day] += netOrderSpend(o);
    }
    const salesChart = Object.entries(dailyMap).map(([date, revenue]) => ({ date, revenue }));

    const productTotals = {};
    for (const o of thisMonthOrders) {
      for (const item of (o.items || [])) {
        const key = item.name || 'Unknown';
        productTotals[key] = (productTotals[key] || 0) + (item.quantity || 1);
      }
    }
    const topProducts = Object.entries(productTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, qty]) => ({ name, qty }));

    const countryMap = {};
    for (const o of allPaidOrders) {
      const c = o.shippingAddress?.country || 'Unknown';
      countryMap[c] = (countryMap[c] || 0) + 1;
    }
    const geoDistribution = Object.entries(countryMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([country, count]) => ({ country, count }));

    res.json({
      revenueThisMonth, revenueLastMonth, revenueChange,
      ordersThisMonth, ordersLastMonth, ordersChange,
      aov, recentOrders, topProducts, salesChart, geoDistribution,
      totalOrders: allPaidOrders.length,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/orders/recent-activity — public endpoint for JustSoldPopup social proof widget
router.get('/recent-activity', async function(req, res) {
  try {
    const orders = await Order.find({ status: { $in: ['paid', 'processing', 'shipped', 'delivered'] } })
      .select('items.name createdAt').sort({ createdAt: -1 }).limit(10);
    const activity = orders.map(o => ({
      item: o.items?.[0]?.name || 'a product',
      createdAt: o.createdAt,
    }));
    res.json(activity);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/orders — list with optional filters
// POST /api/orders/manual — create an order by hand (phone / Instagram-DM /
// in-person sales that never touch Stripe checkout). Totals are computed
// server-side from the submitted line items so a stale client can't write a
// wrong total. Mirrors checkout conventions: same orderNumber format, no
// automatic stock decrement (stock is managed manually everywhere in this
// system), attribution.source = 'manual' so these orders don't pollute the
// channel/ROAS analytics as fake "direct" conversions.
router.post('/manual', requireAuth, async function(req, res) {
  try {
    const {
      customerName, customerEmail, customerPhone,
      shippingAddress, items, shippingCost, status, internalNote,
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'At least one item is required' });
    }
    const cleanItems = [];
    for (const it of items) {
      const price = Number(it.price);
      const quantity = Math.floor(Number(it.quantity));
      if (!it.name || !Number.isFinite(price) || price < 0 || !Number.isFinite(quantity) || quantity < 1) {
        return res.status(400).json({ error: 'Each item needs a name, a non-negative price and a quantity of at least 1' });
      }
      cleanItems.push({
        productId: it.productId || null,
        name: String(it.name),
        price,
        colour: it.colour ? String(it.colour) : undefined,
        size: it.size ? String(it.size) : undefined,
        quantity,
      });
    }

    const ship = Number(shippingCost) || 0;
    if (ship < 0) return res.status(400).json({ error: 'Shipping cost cannot be negative' });
    const subtotal = cleanItems.reduce((s, i) => s + i.price * i.quantity, 0);

    const orderStatus = ['pending', 'paid', 'processing'].includes(status) ? status : 'paid';

    const now = new Date();
    const prefix = `SL-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();

    const addr = shippingAddress && typeof shippingAddress === 'object' ? shippingAddress : {};
    const order = await Order.create({
      orderNumber: `${prefix}-${rand}`,
      customerName: customerName || null,
      customerEmail: customerEmail || null,
      customerPhone: customerPhone || null,
      shippingAddress: {
        name: customerName || undefined,
        line1: addr.line1 || undefined,
        line2: addr.line2 || undefined,
        city: addr.city || undefined,
        state: addr.state || undefined,
        postalCode: addr.postalCode || undefined,
        country: addr.country || undefined,
      },
      items: cleanItems,
      subtotal,
      shippingCost: ship,
      total: subtotal + ship,
      status: orderStatus,
      statusHistory: [{
        status: orderStatus,
        note: 'Order created manually in admin',
        changedBy: req.user?.id || null,
        timestamp: now,
      }],
      internalNote: internalNote || undefined,
      attribution: { source: 'manual', medium: 'admin', campaign: 'none' },
    });

    await syncAfterOrderChange(order);
    res.status(201).json(order);
  } catch (err) {
    console.error('[orders] manual create error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/', requireAuth, async function(req, res) {
  try {
    const { status, search, from, to, page = 1, limit = 50 } = req.query;
    const filter = {};

    if (status && status !== 'all') {
      const statuses = status.split(',').filter(s => VALID_STATUSES.includes(s));
      if (statuses.length) filter.status = { $in: statuses };
    }
    const searchText = typeof search === 'string' ? search.trim() : '';
    if (searchText) {
      const orderRef = searchText.replace(/^#\s*/, '');
      const buyer = new RegExp(escapeRegex(searchText), 'i');
      filter.$or = [{ customerName: buyer }, { customerEmail: buyer }, { 'shippingAddress.name': buyer }];
      if (orderRef) filter.$or.push({ orderNumber: new RegExp(escapeRegex(orderRef), 'i') });
      if (/^[0-9a-f]{24}$/i.test(orderRef)) filter.$or.push({ _id: orderRef });
      if (/^[0-9a-f]{8}$/i.test(orderRef)) {
        // Older orders display the final eight digits of their ObjectId.
        filter.$or.push({ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: orderRef + '$', options: 'i' } } });
      }
    }
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      // 'to' may be a date-only string ("2026-05-19") from the date picker — append end-of-day
      // suffix for correct inclusive range. If it already contains a time component (full ISO),
      // parse it directly to avoid producing an invalid date string.
      if (to) filter.createdAt.$lte = to.includes('T') ? new Date(to) : new Date(to + 'T23:59:59.999Z');
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      Order.countDocuments(filter),
    ]);

    res.json({ orders, total, page: pageNum, pages: Math.ceil(total / limitNum) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/orders/status-counts — order counts per status (for filter chips)
router.get('/status-counts', requireAuth, async function(req, res) {
  try {
    const results = await Order.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const counts = {};
    let total = 0;
    for (const r of results) {
      counts[r._id] = r.count;
      total += r.count;
    }
    res.json({ counts, total });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/orders/:id — single order full detail
router.get('/:id', requireAuth, async function(req, res) {
  try {
    const savedOrder = await Order.findById(req.params.id);
    if (!savedOrder) return res.status(404).json({ error: 'Not found' });
    const order = savedOrder.toJSON();

    const productIds = order.items.map(item => item.productId).filter(Boolean);
    const bundleIds = order.items.map(item => item.bundleId).filter(Boolean);
    const [products, bundles] = await Promise.all([
      productIds.length
        ? Product.find({ _id: { $in: productIds } }).select('slug status image images').lean()
        : [],
      bundleIds.length
        ? Bundle.find({ _id: { $in: bundleIds } }).select('slug status heroImage').lean()
        : [],
    ]);
    const productsById = new Map(products.map(product => [String(product._id), product]));
    const bundlesById = new Map(bundles.map(bundle => [String(bundle._id), bundle]));

    for (const item of order.items) {
      const product = productsById.get(String(item.productId));
      const bundle = bundlesById.get(String(item.bundleId));
      const listing = bundle || product;
      if (!listing) continue;

      const colourImage = item.colour && product?.images?.find(
        image => image.associatedColour?.toLowerCase() === item.colour.toLowerCase(),
      );
      item.image ||= bundle?.heroImage?.url || colourImage?.url || product?.image
        || product?.images?.find(image => image.isPrimary)?.url || product?.images?.[0]?.url;
      item.catalogue = { _id: listing._id, slug: listing.slug, status: listing.status, isBundle: Boolean(bundle) };
    }

    res.json(order);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/orders/:id/status — change status + optional email notification
router.put('/:id/status', requireAuth, async function(req, res) {
  try {
    const { status, note, sendEmail = true, force = false } = req.body;
    if (typeof force !== 'boolean' || typeof sendEmail !== 'boolean' || (note !== undefined && (typeof note !== 'string' || note.length > 5000))) return res.status(400).json({ error: 'Invalid status update' });
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const current = await Order.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ error: 'Not found' });

    if (current.status === status) return res.json(current);

    // Re-selecting the same status is a no-op, not an illegal move.
    if (current.status !== status) {
      const allowed = STATUS_TRANSITIONS[current.status] ?? [];
      if (!allowed.includes(status) && !force) {
        // 409, not 400: the request is well-formed, it conflicts with the
        // order's actual state. `force` exists because real fulfilment has
        // genuine corrections, and blocking those outright would just push the
        // founder into editing the database by hand.
        return res.status(409).json({
          error: `An order that is "${current.status}" cannot become "${status}".`,
          allowed,
          hint: allowed.length
            ? `Valid next steps: ${allowed.join(', ')}.`
            : `"${current.status}" is a final state.`,
          overridable: true,
        });
      }
    }

    const update = {
      status, customerSyncPending: true,
      $push: {
        statusHistory: {
          status,
          // Record the override, so a corrected order is distinguishable from
          // a normal one when someone reads the history later.
          note: (note || '') + (force && current.status !== status ? ` [forced from ${current.status}]` : ''),
          changedBy: req.user.userId,
          timestamp: new Date(),
        },
      },
    };
    if (status === 'shipped') update.shippedAt = new Date();
    if (status === 'delivered') update.deliveredAt = new Date();

    const order = await Order.findOneAndUpdate({ _id: req.params.id, status: current.status }, update, { returnDocument: 'after', runValidators: true });
    if (!order) return res.status(409).json({ error: 'Order changed; refresh before trying again' });
    await syncAfterOrderChange(order);

    recordAudit(req, 'order.status', {
      targetType: 'Order',
      targetId: order._id,
      meta: { status, note: note || '' },
    });

    if (sendEmail && STATUS_EMAIL_FNS[status] && order.customerEmail) {
      STATUS_EMAIL_FNS[status](order).catch(err =>
        console.error(`[EMAIL] Status ${status} email failed:`, err.message)
      );
    }

    res.json(order);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/orders/:id/tracking
router.put('/:id/tracking', requireAuth, async function(req, res) {
  try {
    const { trackingNumber, trackingUrl, carrier, estimatedDelivery } = req.body;
    const update = {};
    if (trackingNumber !== undefined) update.trackingNumber = trackingNumber;
    if (trackingUrl !== undefined) update.trackingUrl = trackingUrl;
    if (carrier !== undefined) update.carrier = carrier;
    if (estimatedDelivery !== undefined) {
      update.estimatedDelivery = estimatedDelivery ? new Date(estimatedDelivery) : null;
    }

    const order = await Order.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after' });
    if (!order) return res.status(404).json({ error: 'Not found' });
    res.json(order);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/orders/:id/notes
router.put('/:id/notes', requireAuth, async function(req, res) {
  try {
    const { customerNote, internalNote } = req.body;
    const update = {};
    if (customerNote !== undefined) update.customerNote = customerNote;
    if (internalNote !== undefined) update.internalNote = internalNote;

    const order = await Order.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after' });
    if (!order) return res.status(404).json({ error: 'Not found' });
    res.json(order);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/orders/:id/recovery-email — manually (re)send a cart-recovery email.
// Sends the next un-sent sequence by default, or a specific ?seq=. Mirrors the
// automated cron logic in services/cartRecovery.js but admin-triggered.
router.post('/:id/recovery-email', requireAuth, async function(req, res) {
  try {
    const { sendCartRecoveryEmail } = require('../services/email');
    const order = await Order.findById(req.params.id).lean();
    if (!order) return res.status(404).json({ error: 'Not found' });
    if (order.status !== 'pending') return res.status(400).json({ error: 'Order is not a pending (abandoned) cart' });
    if (!order.customerEmail) return res.status(400).json({ error: 'No customer email on this order' });
    if (order.recoveryUnsubscribed) return res.status(400).json({ error: 'Customer unsubscribed from recovery emails' });

    const sentSeqs = new Set((order.recoveryEmails || []).map(r => r.seq));
    const seq = req.body.seq ? Number(req.body.seq) : ([1, 2, 3].find(s => !sentSeqs.has(s)) || 3);

    if (![1, 2, 3].includes(seq)) return res.status(400).json({ error: 'Choose recovery email 1, 2 or 3' });
    if (!(await sendCartRecoveryEmail(order, seq))) return res.status(409).json({ error: 'This recovery email is paused or email is unavailable' });
    const updated = await Order.findByIdAndUpdate(
      req.params.id,
      { $push: { recoveryEmails: { seq, sentAt: new Date() } } },
      { returnDocument: 'after' }
    );
    res.json({ sent: seq, recoveryEmails: updated.recoveryEmails });
  } catch (err) {
    console.error('[orders/recovery-email]', err.message);
    res.status(500).json({ error: 'Failed to send recovery email' });
  }
});

// POST /api/orders/:id/refund — issue a (partial or full) Stripe refund
router.post('/:id/refund', requireAuth, async function(req, res) {
  try {
    const { amount, reason } = req.body;
    if (!amount || typeof amount !== 'number' || amount <= 0) {
      return res.status(400).json({ error: 'amount (in euros) must be a positive number' });
    }

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Not found' });
    if (!['paid', 'processing', 'shipped', 'delivered', 'partially_refunded'].includes(order.status)) {
      return res.status(400).json({ error: 'Order cannot be refunded in its current status' });
    }

    if ((order.displayCurrency || 'EUR').toUpperCase() !== 'EUR') {
      return res.status(409).json({ error: 'This order was charged in another currency. Use Stripe to refund in the original charge currency; this EUR-only refund action cannot safely convert it.' });
    }
    const remaining = Math.max(0, (order.total || 0) - (order.refundedAmount || 0));
    if (!Number.isFinite(amount) || Math.round(amount * 100) <= 0 || Math.round(amount * 100) > Math.round(remaining * 100)) {
      return res.status(400).json({ error: 'Refund exceeds the remaining paid amount or is not a valid cent amount' });
    }

    // Determine which Stripe identifier to refund against
    const chargeId = order.stripeChargeId;
    const paymentIntentId = order.stripePaymentIntentId;
    if (!chargeId && !paymentIntentId) {
      return res.status(400).json({ error: 'No Stripe charge or payment intent found on this order' });
    }

    const amountCents = Math.round(amount * 100);
    const refundParams = {
      amount: amountCents,
      reason: reason || 'requested_by_customer',
    };
    if (chargeId) {
      refundParams.charge = chargeId;
    } else {
      refundParams.payment_intent = paymentIntentId;
    }

    const stripeRefund = await stripe.refunds.create(refundParams);

    const totalRefunded = (order.refundedAmount || 0) + amount;
    const isFullRefund = totalRefunded >= (order.total || 0) - 0.01;

    const update = {
      refundedAmount: totalRefunded,
      'costs.refundedAmount': totalRefunded,
      customerSyncPending: true,
      refundedAt: new Date(),
      refundReason: reason || '',
      status: isFullRefund ? 'refunded' : 'partially_refunded',
      $push: {
        refunds: {
          stripeRefundId: stripeRefund.id,
          amount,
          reason: reason || '',
          createdAt: new Date(),
        },
        statusHistory: {
          status: isFullRefund ? 'refunded' : 'partially_refunded',
          note: `Refunded €${amount.toFixed(2)}${reason ? ` — ${reason}` : ''}`,
          changedBy: req.user.userId,
          timestamp: new Date(),
        },
      },
    };

    const updated = await Order.findByIdAndUpdate(req.params.id, update, { returnDocument: 'after' });
    await syncAfterOrderChange(updated);
    // Independent, append-only record of the refund — survives later edits to
    // the order document.
    recordAudit(req, 'order.refund', {
      targetType: 'Order',
      targetId: order._id,
      meta: { amount, reason: reason || '', stripeRefundId: stripeRefund.id, newStatus: update.status },
    });
    res.json(updated);
  } catch (err) {
    const stripeMsg = err.raw?.message || err.message;
    res.status(500).json({ error: stripeMsg });
  }
});

module.exports = router;
