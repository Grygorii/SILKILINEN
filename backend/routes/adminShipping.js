const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { COUNTRY_CODES, countryCode } = require('../config/deliveryCountries');
const { recordAudit } = require('../services/auditLog');
const {
  getEffectiveRates,
  saveShippingOverrides,
  loadShippingOverrides,
  NUMERIC_FIELDS,
  getDeliverySettings,
  saveDeliveryOffer,
  saveDeliveryCountry,
} = require('../services/shipping');

router.use(requireAuth);
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// GET /api/admin/shipping-rates — every tier with its defaults and the
// currently effective (possibly overridden) values, for the editor UI.
router.get('/', async function(req, res) {
  try {
    res.json({ tiers: getEffectiveRates() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/admin/shipping-rates — replace the numeric overrides.
// Body: { overrides: { "<tier label>": { cost?, freeThreshold?, deliveryMin?, deliveryMax? } } }
// Only known tier labels and the four numeric fields are accepted; values
// must be valid euro amounts or whole business days. Country-specific
// rates and availability are stored separately by the delivery editor.
router.put('/', async function(req, res) {
  try {
    const input = req.body?.overrides;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return res.status(400).json({ error: 'overrides object required' });
    }

    const regionalDefaults = new Map(getEffectiveRates().map(tier => [tier.label, tier.defaults]));
    const clean = {};

    for (const [label, fields] of Object.entries(input)) {
      if (!regionalDefaults.has(label)) {
        return res.status(400).json({ error: `Unknown shipping tier: "${label}"` });
      }
      if (!fields || typeof fields !== 'object') continue;
      const entry = {};
      for (const f of NUMERIC_FIELDS) {
        if (fields[f] === undefined || fields[f] === null || fields[f] === '') continue;
        const n = Number(fields[f]);
        const days = f === 'deliveryMin' || f === 'deliveryMax';
        if (days ? !Number.isInteger(n) || n < 0 || n > 365 : !euroAmount(n)) {
          return res.status(400).json({ error: `${label}: ${f} must be a non-negative number` });
        }
        entry[f] = n;
      }
      const defaults = regionalDefaults.get(label);
      if ((entry.deliveryMin ?? defaults.deliveryMin) > (entry.deliveryMax ?? defaults.deliveryMax)) {
        return res.status(400).json({ error: `${label}: delivery min cannot exceed max` });
      }
      if (Object.keys(entry).length > 0) clean[label] = entry;
    }

    await saveShippingOverrides(clean);
    res.json({ ok: true, tiers: getEffectiveRates() });
  } catch (err) {
    console.error('[adminShipping] save error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/admin/shipping-rates/reset — drop all overrides, back to code defaults.
router.post('/reset', async function(req, res) {
  try {
    await saveShippingOverrides({});
    await loadShippingOverrides();
    res.json({ ok: true, tiers: getEffectiveRates() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});


function euroAmount(value) {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(Math.round(value * 100))
    && Math.abs(value * 100 - Math.round(value * 100)) < 0.00001;
}

function validMethod(method) {
  if (!method || typeof method.id !== 'string' || !/^[a-z0-9-]{1,50}$/.test(method.id)) return false;
  if (typeof method.label !== 'string' || !method.label.trim() || method.label.trim().length > 80 || /[\r\n]/.test(method.label)) return false;
  if (!euroAmount(method.cost) || typeof method.freeEligible !== 'boolean' || typeof method.active !== 'boolean') return false;
  if (method.tracked !== null && typeof method.tracked !== 'boolean') return false;
  return Number.isInteger(method.deliveryMin) && Number.isInteger(method.deliveryMax)
    && method.deliveryMin >= 0 && method.deliveryMax >= method.deliveryMin && method.deliveryMax <= 365;
}

function deliveryView() {
  return { ...getDeliverySettings(), countryCodes: COUNTRY_CODES, regions: getEffectiveRates() };
}

router.get('/delivery', async (req, res) => {
  await loadShippingOverrides();
  res.json(deliveryView());
});

router.put('/delivery/offer', async (req, res) => {
  const { enabled, threshold } = req.body || {};
  if (typeof enabled !== 'boolean' || (threshold !== null && !euroAmount(threshold))) {
    return res.status(400).json({ error: 'Use a non-negative amount in euros with up to two decimal places, or leave it blank to use regional thresholds.' });
  }
  await saveDeliveryOffer({ enabled, threshold });
  recordAudit(req, 'shipping.offer', { targetType: 'Delivery', meta: { enabled, threshold } });
  res.json(deliveryView());
});

router.put('/delivery/country/:country', async (req, res) => {
  const code = countryCode(req.params.country);
  const { enabled, methods } = req.body || {};
  const inherited = methods === null;
  if (!code || typeof enabled !== 'boolean' || (!inherited && (!Array.isArray(methods) || !methods.every(validMethod)))) {
    return res.status(400).json({ error: 'Enter a valid country, service name, price and delivery range (0 to 365 business days).' });
  }
  if (!inherited && new Set(methods.map(method => method.id)).size !== methods.length) {
    return res.status(400).json({ error: 'Delivery options must have unique IDs.' });
  }
  if (enabled && !inherited && !methods.some(method => method.active)) {
    return res.status(400).json({ error: 'Enable a delivery option or switch the country off.' });
  }
  const clean = inherited ? null : methods.map(({ id, label, cost, deliveryMin, deliveryMax, tracked, active, freeEligible }) =>
    ({ id, label: label.trim(), cost, deliveryMin, deliveryMax, tracked, active, freeEligible }));
  await saveDeliveryCountry(code, { enabled, methods: clean });
  recordAudit(req, 'shipping.country', { targetType: 'Delivery', targetId: code, meta: { enabled } });
  res.json(deliveryView());
});

module.exports = router;
