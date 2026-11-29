const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  campaignKey: { type: String, unique: true, required: true },
  name: { type: String, required: true },
  subject: { type: String, required: true },
  body: { type: String, required: true },
  promoCode: String,
  presentation: { type: String, enum: ['standard', 'christmas'], default: 'standard' },
  featuredProductIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  promoValue: Number,
  audience: { type: [String], default: [] },
  status: { type: String, enum: ['draft', 'queued', 'paused'], default: 'draft' },
}, { timestamps: true });
schema.index({ audience: 1 });
module.exports = mongoose.model('EmailCampaign', schema);
