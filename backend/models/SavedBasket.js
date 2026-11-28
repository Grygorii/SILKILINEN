const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  _id: { type: String, required: true }, // SHA-256 hash of the secret in the link.
  recipientWindow: { type: String, required: true, unique: true },
  items: [{
    productId: String,
    bundleId: String,
    name: String,
    size: String,
    colour: String,
    price: Number,
    image: String,
    quantity: Number,
    includedProducts: [{ productId: String, name: String, quantity: Number, _id: false }],
    _id: false,
  }],
  delivery: { country: String, methodId: String },
  expiresAt: { type: Date, required: true },
});
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('SavedBasket', schema);
