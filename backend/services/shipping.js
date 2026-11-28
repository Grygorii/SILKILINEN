'use strict';

const SystemState = require('../models/SystemState');

const { DEFAULT_COUNTRIES, countryCode } = require('../config/deliveryCountries');

const OVERRIDES_KEY = 'shippingRateOverrides';
const SETTINGS_KEY = 'deliverySettings';
const INITIAL_OFFER = { enabled: true, threshold: null };
let delivery = { offer: INITIAL_OFFER, countries: {} };
let refreshSequence = 0;

const TIERS = [
  {
    countries: ['IE'],
    label: 'Ireland',
    cost: 4.99,
    freeThreshold: 150,
    deliveryMin: 3,
    deliveryMax: 5,
  },
  {
    // GB includes Northern Ireland (IM, JE, GG = Crown dependencies, treated same)
    countries: ['GB', 'IM', 'JE', 'GG'],
    label: 'United Kingdom',
    cost: 14.99,
    freeThreshold: 150,
    deliveryMin: 3,
    deliveryMax: 5,
  },
  {
    countries: [
      'AT','BE','BG','CY','CZ','DE','DK','EE','ES','FI','FR','GR','HR',
      'HU','IT','LT','LU','LV','MT','NL','PL','PT','RO','SE','SI','SK',
      'NO','CH','IS','LI',
    ],
    label: 'Europe',
    cost: 9.99,
    freeThreshold: 150,
    deliveryMin: 5,
    deliveryMax: 10,
  },
  {
    countries: ['US', 'CA', 'AU', 'NZ'],
    label: 'US / Canada / Australia',
    cost: 14.99,
    freeThreshold: 150,
    deliveryMin: 7,
    deliveryMax: 14,
  },
];

const WORLDWIDE = {
  label: 'Worldwide',
  cost: 19.99,
  freeThreshold: 150,
  deliveryMin: 10,
  deliveryMax: 21,
};

// label → { cost?, freeThreshold?, deliveryMin?, deliveryMax? }
let overrides = {};

const NUMERIC_FIELDS = ['cost', 'freeThreshold', 'deliveryMin', 'deliveryMax'];

function effectiveTier(tier) {
  const o = overrides[tier.label];
  if (!o) return tier;
  const merged = { ...tier };
  for (const f of NUMERIC_FIELDS) {
    if (typeof o[f] === 'number' && Number.isFinite(o[f]) && o[f] >= 0) merged[f] = o[f];
  }
  return merged;
}

function applySettings(value) {
  delivery = {
    offer: { ...INITIAL_OFFER, ...value?.offer },
    countries: value?.countries || {},
  };
}

async function loadShippingOverrides() {
  const sequence = ++refreshSequence;
  try {
    const docs = await SystemState.find({ key: { $in: [OVERRIDES_KEY, SETTINGS_KEY] } }).lean();
    if (sequence !== refreshSequence) return;
    overrides = docs.find(doc => doc.key === OVERRIDES_KEY)?.value || {};
    applySettings(docs.find(doc => doc.key === SETTINGS_KEY)?.value);
  } catch (err) {
    console.warn('[shipping] could not refresh delivery settings:', err.code || err.name);
  }
}

async function saveShippingOverrides(next) {
  await SystemState.findOneAndUpdate({ key: OVERRIDES_KEY }, { value: next }, { upsert: true });
  refreshSequence++;
  overrides = next;
}

async function saveDeliveryField(path, value) {
  const doc = await SystemState.findOneAndUpdate(
    { key: SETTINGS_KEY }, { $set: { ['value.' + path]: value } }, { upsert: true, returnDocument: 'after' },
  ).lean();
  refreshSequence++;
  applySettings(doc.value);
}

function saveDeliveryOffer(offer) {
  return saveDeliveryField('offer', offer);
}

function saveDeliveryCountry(code, config) {
  if (countryCode(code) !== code) throw new TypeError('Invalid delivery country');
  return saveDeliveryField('countries.' + code, config);
}

// All tiers with defaults + currently effective values — for the admin UI.
function getEffectiveRates() {
  return [...TIERS, WORLDWIDE].map(t => ({
    label: t.label,
    countries: t.countries || null, // null = worldwide fallback
    defaults: { cost: t.cost, freeThreshold: t.freeThreshold, deliveryMin: t.deliveryMin, deliveryMax: t.deliveryMax },
    effective: (({ cost, freeThreshold, deliveryMin, deliveryMax }) => ({ cost, freeThreshold, deliveryMin, deliveryMax }))(effectiveTier(t)),
  }));
}

function getTierForCountry(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const code = value.trim().toUpperCase();
  return effectiveTier(TIERS.find(tier => tier.countries.includes(code)) || WORLDWIDE);
}

function inheritedMethod(tier) {
  return {
    id: 'standard', label: 'Standard delivery', cost: tier.cost,
    deliveryMin: tier.deliveryMin, deliveryMax: tier.deliveryMax,
    active: true, tracked: null, freeEligible: true,
  };
}

function getCountryDelivery(code) {
  const tier = getTierForCountry(code) || effectiveTier(WORLDWIDE);
  const saved = delivery.countries[code];
  return {
    country: code,
    region: tier.label,
    enabled: saved?.enabled ?? DEFAULT_COUNTRIES.includes(code),
    inherited: !saved?.methods,
    methods: saved?.methods || [inheritedMethod(tier)],
  };
}

function getManagedCountries() {
  return [...new Set([...DEFAULT_COUNTRIES, ...Object.keys(delivery.countries)])];
}

function getDeliverySettings() {
  return { offer: delivery.offer, countries: getManagedCountries().map(getCountryDelivery) };
}

function offerThreshold(tier, method) {
  if (!delivery.offer.enabled || !method.freeEligible) return null;
  return delivery.offer.threshold ?? tier.freeThreshold;
}

function rateFor(method, tier, subtotal, hasCountry = true) {
  const freeThreshold = offerThreshold(tier, method);
  const isFree = method.cost === 0 || (hasCountry && freeThreshold !== null && subtotal >= freeThreshold);
  return {
    id: method.id, label: method.label, tracked: method.tracked,
    cost: isFree ? 0 : method.cost, isFree, freeThreshold,
    deliveryMin: method.deliveryMin, deliveryMax: method.deliveryMax,
  };
}

function getDeliveryOptions(value, subtotal) {
  const code = countryCode(value);
  if (!code) return [];
  const country = getCountryDelivery(code);
  if (!country.enabled) return [];
  const tier = getTierForCountry(code);
  return country.methods.filter(method => method.active).map(method => rateFor(method, tier, subtotal));
}

function getPublicDelivery() {
  const destinations = getManagedCountries().flatMap(country => {
    const config = getCountryDelivery(country);
    if (!config.enabled) return [];
    const methods = config.methods.filter(method => method.active).map(method => {
      const { id, label, cost, tracked, deliveryMin, deliveryMax } = method;
      return { id, label, cost, tracked, deliveryMin, deliveryMax, freeThreshold: offerThreshold(getTierForCountry(country), method) };
    });
    return methods.length ? [{ country, region: config.region, methods }] : [];
  });
  const thresholds = destinations.map(({ methods }) => {
    const available = methods.map(method => method.cost === 0 ? 0 : method.freeThreshold).filter(value => value !== null);
    return available.length ? Math.min(...available) : null;
  });
  const universalFreeThreshold = thresholds.length && thresholds.every(value => value !== null) ? Math.max(...thresholds) : null;
  return { destinations, universalFreeThreshold };
}

function calculateShipping(value, subtotal = 0, methodId) {
  const code = countryCode(value);
  const options = getDeliveryOptions(code, subtotal);
  if (options.length) return options.find(option => option.id === methodId) || options[0];

  // Preserve the regional fallback for cart previews and older order records.
  // Checkout separately validates that the country and service are available.
  const tier = getTierForCountry(value) || effectiveTier(WORLDWIDE);
  return rateFor({ ...inheritedMethod(tier), label: tier.label }, tier, subtotal, Boolean(value));
}

module.exports = {
  calculateShipping, getTierForCountry, getDeliveryOptions, getDeliverySettings, getPublicDelivery,
  loadShippingOverrides, saveShippingOverrides, saveDeliveryOffer, saveDeliveryCountry, getEffectiveRates, NUMERIC_FIELDS,
};
