const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  _id: String,
  at: { type: Date, required: true },
  campaigns: { type: [String], default: [] },
  readAt: Date,
});
schema.index({ at: -1 });
module.exports = mongoose.model('MarketingOptOut', schema);
