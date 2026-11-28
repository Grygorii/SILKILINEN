const EmailActivity = require('../models/EmailActivity');
const EmailTemplate = require('../models/EmailTemplate');
const Order = require('../models/Order');
const { buildCustomEmail, buildSilkCare } = require('./email');
const { deliver, isEmailPaused } = require('./emailDelivery');
const { SILK_CARE } = require('./emailCatalog');
const { SHIPMENT_STATUSES } = require('../utils/orderStates');
const { latestSilkCareCutoff, silkCareMarketingCustomer } = require('./silkCareFollowUp');

const LEASE_MS = 5 * 60_000;
const RETRY_MS = 23 * 3600_000;
const terminal = ['cancelled', 'failed', 'refunded', 'returned'];

async function processEmailFollowUps(now = new Date()) {
  if (!process.env.RESEND_API_KEY) return 0;
  const expired = new Date(now.getTime() - RETRY_MS);
  const free = { $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] };
  await EmailActivity.updateMany(
    { status: 'scheduled', firstAttemptAt: { $lte: expired }, ...free },
    { $set: { status: 'failed', failure: 'retry_window_expired', occurredAt: now }, $unset: { sender: 1, body: 1, leaseUntil: 1 } },
  );
  await EmailActivity.updateMany(
    { key: SILK_CARE.key, status: 'scheduled', occurredAt: { $lt: latestSilkCareCutoff(now) }, ...free },
    { $set: { status: 'cancelled', occurredAt: now }, $unset: { sender: 1, leaseUntil: 1 } },
  );
  const enabled = await EmailTemplate.distinct('key', { kind: 'custom', enabled: true });
  if (!(await isEmailPaused(SILK_CARE.key))) enabled.push(SILK_CARE.key);
  if (!enabled.length) return 0;

  let sent = 0;
  for (let i = 0; i < 30; i++) {
    const leaseUntil = new Date(Math.max(now.getTime(), Date.now()) + LEASE_MS);
    const job = await EmailActivity.findOneAndUpdate(
      { status: 'scheduled', key: { $in: enabled }, dueAt: { $lte: now }, ...free },
      [{ $set: {
        leaseUntil,
        firstAttemptAt: { $ifNull: ['$firstAttemptAt', now] },
        attempts: { $add: [{ $ifNull: ['$attempts', 0] }, 1] },
      } }],
      { returnDocument: 'after', sort: { dueAt: 1 }, updatePipeline: true },
    ).select('+body +sender').lean();
    if (!job) break;

    const claim = { _id: job._id, leaseUntil, status: 'scheduled' };
    const care = job.key === SILK_CARE.key;
    const enabledNow = care ? !(await isEmailPaused(job.key)) : await EmailTemplate.exists({ key: job.key, enabled: true });
    if (!enabledNow) {
      const unset = { leaseUntil: 1 };
      if (job.attempts === 1) unset.firstAttemptAt = 1;
      await EmailActivity.updateOne(claim, { $unset: unset, $inc: { attempts: -1 } });
      continue;
    }

    const order = await Order.findById(job.orderId)
      .select('status customerEmail customerSyncStatus customerId customerReceivedAt reviewRequestSentAt').lean();
    const validCareOrder = SHIPMENT_STATUSES.includes(order?.status)
      && order.reviewRequestSentAt?.getTime() === job.occurredAt.getTime();
    const stillEligible = order && order.customerSyncStatus !== 'erased' && job.recipient
      && order.customerEmail?.trim().toLowerCase() === job.recipient
      && (care ? validCareOrder : job.trigger === 'order-cancelled' ? order.status === 'cancelled' : !terminal.includes(order.status));
    if (!stillEligible || !(await EmailActivity.exists(claim))) {
      await EmailActivity.updateOne(claim, {
        $set: { status: 'cancelled', occurredAt: now },
        $unset: { sender: 1, body: 1, leaseUntil: 1, ...(order?.customerSyncStatus === 'erased' ? { recipient: 1 } : {}) },
      });
      continue;
    }

    let response;
    try {
      const customer = care ? await silkCareMarketingCustomer(order, job.recipient) : null;
      const message = care ? buildSilkCare({ email: job.recipient, marketingCustomerId: customer?._id })
        : buildCustomEmail(job, job.recipient);
      const key = care ? SILK_CARE.key + '/' + job.orderId : 'admin-follow-up/' + job._id;
      response = await deliver({ ...message, from: job.sender }, key);
    } catch (err) {
      const retry = job.attempts < 4;
      await EmailActivity.updateOne(claim, retry
        ? { $set: { dueAt: new Date(now.getTime() + (2 ** job.attempts) * 60_000) }, $unset: { leaseUntil: 1 } }
        : { $set: { status: 'failed', failure: err.code || 'send_failed', occurredAt: new Date() }, $unset: { sender: 1, body: 1, leaseUntil: 1 } });
      continue;
    }

    const saved = await EmailActivity.updateOne(claim, {
      $set: { status: 'sent', providerId: response.id, occurredAt: new Date() },
      $unset: { sender: 1, body: 1, leaseUntil: 1 },
    });
    sent += saved.modifiedCount;
  }
  return sent;
}

module.exports = { processEmailFollowUps };
