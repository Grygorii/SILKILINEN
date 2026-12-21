'use strict';

const SystemState = require('../models/SystemState');
const KEY = 'storeNotice';
const LANGUAGES = ['en', 'de', 'fr', 'it', 'es'];
const PLACEMENTS = ['allPages', 'product', 'checkout', 'cart'];
const DATE_FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' });

// Migrate the previous hardcoded notice on first read. A saved disabled
// setting always wins; the legacy message can never resurrect after expiry.
const DEFAULT_NOTICE = {
  enabled: true,
  startDate: '',
  endDate: '2027-01-10',
  messages: {
    en: 'Orders placed now will ship from 10 January 2027. Delivery times start at dispatch.',
    de: 'Wir versenden neue Bestellungen ab dem 10. Januar 2027. Die Lieferzeit beginnt mit dem Versand.',
    fr: 'Expédition des commandes à partir du 10 janvier 2027. Les délais de livraison courent à partir de l’expédition.',
    it: 'Spediremo gli ordini dal 10 gennaio 2027. I tempi di consegna decorrono dalla spedizione.',
    es: 'Enviaremos los pedidos a partir del 10 de enero de 2027. Los plazos de entrega cuentan desde el envío.',
  },
  placements: { allPages: true, product: true, checkout: true, cart: true, email: true },
};

function irelandDate(now = new Date()) {
  const parts = Object.fromEntries(DATE_FORMAT.formatToParts(now).map(p => [p.type, p.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

function validDate(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function validateNotice(input) {
  if (!input || typeof input.enabled !== 'boolean') throw new Error('Enabled must be true or false.');
  const { enabled, startDate, endDate } = input;
  if (!validDate(startDate) || !validDate(endDate)) throw new Error('Choose valid dates.');
  if (startDate && endDate && startDate > endDate) throw new Error('End date must be on or after start date.');
  const messages = {};
  for (const lang of LANGUAGES) {
    const text = input.messages?.[lang] ?? '';
    if (typeof text !== 'string' || text.length > 500) throw new Error('Each message must contain at most 500 characters.');
    messages[lang] = text.trim();
  }
  if (enabled && !messages.en) throw new Error('Enter the customer message before enabling.');
  const placements = {};
  for (const key of PLACEMENTS) {
    if (typeof input.placements?.[key] !== 'boolean') throw new Error('Invalid display location.');
    placements[key] = input.placements[key];
  }
  // Old records predate the email option. Preserve only the existing holiday
  // dispatch notice; unrelated announcements require explicit email opt-in.
  if (input.placements?.email !== undefined && typeof input.placements.email !== 'boolean') throw new Error('Invalid email display location.');
  placements.email = input.placements?.email ?? (messages.en === DEFAULT_NOTICE.messages.en && (placements.allPages || placements.checkout));
  if (enabled && !Object.values(placements).some(Boolean)) throw new Error('Choose at least one display location.');
  return { enabled, startDate, endDate, messages, placements };
}

function activeNotice(notice, now = new Date()) {
  const day = irelandDate(now);
  if (!notice.enabled || !notice.messages.en || (notice.startDate && day < notice.startDate) || (notice.endDate && day > notice.endDate)) return null;
  return notice;
}

let cached = null;
let expires = 0;
let generation = 0;

async function getNotice({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() < expires) return cached;
  const version = generation;
  const row = await SystemState.findOne({ key: KEY }).lean();
  const notice = row ? validateNotice(row.value) : validateNotice(DEFAULT_NOTICE);
  if (version !== generation && cached) return cached;
  cached = notice;
  expires = Date.now() + 15000;
  return notice;
}

async function saveNotice(input) {
  const notice = validateNotice(input);
  await SystemState.findOneAndUpdate({ key: KEY }, { $set: { value: notice } }, { upsert: true });
  generation++;
  cached = notice;
  expires = Date.now() + 15000;
  return notice;
}

function emailNoticeMessage(notice, now = new Date()) {
  const live = activeNotice(notice, now);
  return live?.placements.email ? live.messages.en : '';
}

module.exports = { emailNoticeMessage, DEFAULT_NOTICE, validateNotice, activeNotice, irelandDate, getNotice, saveNotice };
