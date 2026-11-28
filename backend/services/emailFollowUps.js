const EmailActivity = require('../models/EmailActivity');
const EmailTemplate = require('../models/EmailTemplate');
const Order = require('../models/Order');
const { buildCustomEmail } = require('./email');
const { deliver } = require('./emailDelivery');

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
  const enabled = await EmailTemplate.distinct('key', { kind: 'custom', enabled: true });
  if (!enabled.length) return 0;

  let sent = 0;
  for (let i = 0; i < 30; i++) {
    const leaseUntil = new Date(Date.now() + LEASE_MS);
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
    const enabledNow = await EmailTemplate.exists({ key: job.key, enabled: true });
    if (!enabledNow) {
      await EmailActivity.updateOne(claim, { $unset: { leaseUntil: 1 }, $inc: { attempts: -1 } });
      continue;
    }

    const order = await Order.findById(job.orderId).select('status customerEmail customerSyncStatus').lean();
    const stillEligible = order && order.customerSyncStatus !== 'erased' && job.recipient
      && order.customerEmail?.trim().toLowerCase() === job.recipient
      && (job.trigger === 'order-cancelled' ? order.status === 'cancelled' : !terminal.includes(order.status));
    if (!stillEligible || !(await EmailActivity.exists(claim))) {
      await EmailActivity.updateOne(claim, {
        $set: { status: 'cancelled', occurredAt: now },
        $unset: { sender: 1, body: 1, leaseUntil: 1 },
      });
      continue;
    }

    let response;
    try {
      const message = buildCustomEmail(job, job.recipient);
      response = await deliver({ ...message, from: job.sender }, 'admin-follow-up/' + job._id);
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
