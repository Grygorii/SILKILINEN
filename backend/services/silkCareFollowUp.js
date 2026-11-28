'use strict';

const Order = require('../models/Order');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const EmailActivity = require('../models/EmailActivity');
const EmailTemplate = require('../models/EmailTemplate');
const { normalizeEmail } = require('../utils/customerIdentity');
const { SHIPMENT_STATUSES } = require('../utils/orderStates');
const { fromAddress } = require('./emailDelivery');
const { catalog, SILK_CARE } = require('./emailCatalog');

const DAY_MS = 24 * 60 * 60 * 1000;
const WAIT_MS = SILK_CARE.delayDays * DAY_MS;
const ENROLLMENT_GRACE_MS = 60 * 60_000;
const SILK = /\b(?:silk|silks|soie|seta|seide|seda)\b/i;

function itemContainsSilk(item, products) {
  const product = products.get(String(item.productId));
  const composition = product?.materialComposition?.trim();
  return SILK.test(composition || [item.name, product?.name].filter(Boolean).join(' '));
}

async function queueSilkCareFollowUps(now = new Date()) {
  if (!process.env.RESEND_API_KEY) return 0;
  // Allow one hourly enrollment tick past the due time. Never enroll an
  // old backlog from check-ins that predate the rollout.
  const orders = await Order.find({
    status: { $in: SHIPMENT_STATUSES },
    customerSyncStatus: { $ne: 'erased' },
    customerEmail: { $regex: /\S/ },
    reviewRequestSentAt: { $gte: new Date(now.getTime() - WAIT_MS - ENROLLMENT_GRACE_MS), $lte: now },
    silkCareEvaluatedAt: null,
  }).select('customerEmail items.productId items.name items.includedProducts reviewRequestSentAt')
    .sort({ reviewRequestSentAt: 1 }).limit(100).lean();

  if (!orders.length) return 0;
  const itemsFor = order => (order.items || []).flatMap(item => [item, ...(item.includedProducts || [])]);
  const productIds = [...new Set(orders.flatMap(order => itemsFor(order)
    .flatMap(item => item.productId ? [String(item.productId)] : [])))];
  const [matchingProducts, settings] = await Promise.all([
    Product.find({ _id: { $in: productIds } }).select('name materialComposition').lean(),
    EmailTemplate.findOne({ key: SILK_CARE.key }).select('process').lean(),
  ]);
  const products = new Map(matchingProducts.map(product => [String(product._id), product]));

  const jobs = orders.flatMap(order => {
    const recipient = normalizeEmail(order.customerEmail);
    if (!recipient || !itemsFor(order).some(item => itemContainsSilk(item, products))) return [];
    return [{
      updateOne: {
        filter: { key: SILK_CARE.key, orderId: order._id, trigger: SILK_CARE.trigger },
        update: { $setOnInsert: {
          process: settings?.process || catalog[SILK_CARE.key].process,
          recipient,
          subject: SILK_CARE.subject,
          sender: fromAddress(),
          status: 'scheduled',
          occurredAt: order.reviewRequestSentAt,
          dueAt: new Date(order.reviewRequestSentAt.getTime() + WAIT_MS),
        } },
        upsert: true,
      },
    }];
  });

  const result = jobs.length ? await EmailActivity.bulkWrite(jobs, { ordered: false }) : null;
  await Order.updateMany({ _id: { $in: orders.map(order => order._id) }, silkCareEvaluatedAt: null },
    { $set: { silkCareEvaluatedAt: now } }, { timestamps: false });
  return result?.upsertedCount || 0;
}

function latestSilkCareCutoff(now) {
  return new Date(now.getTime() - WAIT_MS - 2 * DAY_MS);
}

async function silkCareMarketingCustomer(order, recipient) {
  if (!order.customerId || (order.status !== 'delivered' && !order.customerReceivedAt)) return null;
  return Customer.exists({
    _id: order.customerId,
    email: recipient,
    emailVerified: true,
    gdprDeletedAt: null,
    marketingConsent: true,
  });
}

module.exports = { queueSilkCareFollowUps, latestSilkCareCutoff, silkCareMarketingCustomer };
