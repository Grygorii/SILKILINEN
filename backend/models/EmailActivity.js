const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  key: { type: String, required: true },
  process: { type: String, required: true },
  recipient: { type: String, lowercase: true, trim: true },
  subject: { type: String, required: true },
  status: { type: String, enum: ['scheduled', 'sent', 'failed', 'cancelled'], required: true },
  occurredAt: { type: Date, required: true },
  providerId: String,
  failure: String,
  orderId: mongoose.Schema.Types.ObjectId,
  trigger: String,
  body: { type: String, select: false },
  sender: { type: String, select: false },
  dueAt: Date,
  leaseUntil: Date,
  firstAttemptAt: Date,
  attempts: { type: Number, default: 0 },
});

schema.index({ occurredAt: -1, _id: -1 });
schema.index({ key: 1, occurredAt: -1, _id: -1 });
schema.index({ status: 1, dueAt: 1 });
schema.index({ recipient: 1, occurredAt: -1 });
schema.index({ providerId: 1 }, { unique: true, sparse: true });
schema.index({ key: 1, orderId: 1, trigger: 1 }, {
  unique: true,
  partialFilterExpression: { orderId: { $exists: true }, trigger: { $exists: true } },
});

module.exports = mongoose.model('EmailActivity', schema);
