const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  kind: { type: String, enum: ['built-in', 'custom'], required: true },
  process: { type: String, required: true, maxlength: 80 },
  enabled: { type: Boolean, required: true },
  wasEnabled: Boolean,
  name: { type: String, maxlength: 80 },
  subject: { type: String, maxlength: 180 },
  body: { type: String, maxlength: 10000 },
  trigger: { type: String, default: '' },
  delayHours: { type: Number, min: 0, max: 720, default: 0 },
}, { timestamps: true });

schema.index({ kind: 1, trigger: 1, enabled: 1 });

module.exports = mongoose.model('EmailTemplate', schema);
