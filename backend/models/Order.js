const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  stripeSessionId: { type: String, default: null },

  // Payment Intent fields (v2 checkout)
  stripePaymentIntentId: { type: String, default: null },
  stripeChargeId: { type: String },
  orderNumber: { type: String },
  customerEmail: { type: String },
  customerName: { type: String },
  customerPhone: { type: String },
  shippingAddress: {
    name: String,
    phone: String,
    line1: String,
    line2: String,
    city: String,
    state: String,
    postalCode: String,
    country: String,
  },
  items: [{
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    // Bundle lines: bundleId set + includedProducts populated. The cart /
    // checkout pipeline never expands a bundle into multiple Order lines —
    // one bundle = one Order item at the discounted price, with the
    // constituent products listed read-only for fulfilment.
    bundleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bundle', default: null },
    includedProducts: [{
      productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
      name: { type: String },
      quantity: { type: Number, default: 1 },
      _id: false,
    }],
    name: { type: String },
    image: { type: String },
    price: { type: Number },
    colour: { type: String },
    size: { type: String },
    quantity: { type: Number },
  }],
  subtotal: { type: Number, default: 0 },
  discountCode: { type: String },
  discountAmount: { type: Number, default: 0 },
  total: { type: Number },
  // All amounts above are EUR (canonical, for single-currency reporting). These
  // record the currency the shopper actually paid in and the amount charged.
  displayCurrency: { type: String, default: 'EUR' },
  exchangeRate: { type: Number, default: 1 },
  chargedTotal: { type: Number },
  shippingCost: { type: Number, default: 0 },
  shippingMethod: { type: String },
  shippingMethodId: String,
  shippingTracked: Boolean,
  shippingDeliveryMin: Number,
  shippingDeliveryMax: Number,

  status: {
    type: String,
    enum: ['pending', 'paid', 'failed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned', 'refunded', 'partially_refunded'],
    default: 'pending',
  },
  statusHistory: [{
    status: { type: String },
    note: { type: String, default: '' },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    timestamp: { type: Date, default: Date.now },
  }],

  trackingNumber: { type: String },
  trackingUrl: { type: String },
  carrier: { type: String },
  shippedAt: { type: Date },
  deliveredAt: { type: Date },
  customerReceivedAt: { type: Date },
  estimatedDelivery: { type: Date },

  // The delivery check-in shares this marker with the former review request.
  reviewRequestSentAt: { type: Date, default: null, index: true },
  reviewRequestStartedAt: { type: Date },
  reviewRequestClaimedAt: { type: Date },
  silkCareEvaluatedAt: { type: Date },
  // Stamped once the buyer's order-confirmation email actually sends, so a
  // Stripe webhook redelivery can re-send a confirmation that failed the first
  // time (transient Resend error / crash) instead of silently never arriving.
  confirmationEmailSentAt: { type: Date, default: null },

  customerNote: { type: String },
  internalNote: { type: String },

  refundedAmount: { type: Number },
  refundedAt: { type: Date },
  refundReason: { type: String },

  refunds: [{
    stripeRefundId: { type: String },
    amount: { type: Number },
    reason: { type: String },
    createdAt: { type: Date, default: Date.now },
    _id: false,
  }],

  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },
  customerSyncVersion: { type: Number, default: 0 },
  customerSyncPending: { type: Boolean, default: true },
  customerSyncStatus: { type: String, default: '' },

  // Storefront language selected when payment was created. Optional so legacy
  // orders remain honestly "not recorded" instead of being labelled English.
  locale: { type: String, enum: ['en', 'de', 'fr', 'it', 'es'] },

  attribution: {
    source:      { type: String, default: 'direct' },
    medium:      { type: String, default: 'none' },
    campaign:    { type: String, default: 'none' },
    referrer:    { type: String, default: '' },
    landingPage: { type: String, default: '' },
    landingId:   String, // Optional link to independently recorded landing evidence.
  },

  // Full UTM snapshot copied from the originating Visit document at order-creation time.
  // attribution.campaign mirrors utm.campaign for backward compat.
  utm: {
    source:   String,
    medium:   String,
    campaign: String,
    term:     String,
    content:  String,
  },

  // Browser session ID from the frontend tracking lib (localStorage).
  // Used to link the originating Visit document to this order after payment.
  browserSessionId: { type: String },

  // Cost tracking for Finance tab
  costs: {
    shippingCost:      { type: Number },     // what it actually cost to ship (manual entry)
    shippingCostNotes: { type: String },
    cogs:              { type: Number },     // null = product had no costing data at time of sale
    stripeFee:         { type: Number },     // from Stripe charge.balance_transaction.fee
    refundedAmount:    { type: Number, default: 0 }, // mirrors refundedAmount, kept in sync
  },

  receiptIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Receipt' }],

  // Cart recovery email tracking
  recoveryEmails: [{
    seq: { type: Number },         // 1, 2, or 3
    sentAt: { type: Date },
    _id: false,
  }],
  recoveryUnsubscribed: { type: Boolean, default: false },
}, { timestamps: true });

orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ customerEmail: 1 });
// Partial unique indexes — only enforce uniqueness when the field is actually set.
// This allows multiple documents with null/undefined (e.g. before payment is created)
// while still preventing duplicate Stripe IDs once set.
orderSchema.index(
  { stripeSessionId: 1 },
  { unique: true, partialFilterExpression: { stripeSessionId: { $type: 'string' } } }
);
orderSchema.index(
  { stripePaymentIntentId: 1 },
  { unique: true, partialFilterExpression: { stripePaymentIntentId: { $type: 'string' } } }
);
orderSchema.index(
  { orderNumber: 1 },
  { unique: true, partialFilterExpression: { orderNumber: { $type: 'string' } } }
);

module.exports = mongoose.model('Order', orderSchema);
