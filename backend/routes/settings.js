'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { getSiteSettings, saveSiteSettings } = require('../services/siteSettings');

const { getNotice, saveNotice, activeNotice, validateNotice } = require('../services/storeNotice');

// Only currently published notices are exposed publicly. Admin reads can
// include disabled and scheduled copy and always read the database.
router.get('/store-notice', async function(req, res) {
  res.set('Cache-Control', 'public, max-age=0, s-maxage=15');
  try { res.json(activeNotice(await getNotice())); }
  catch { res.status(503).json({ error: 'Notice unavailable' }); }
});

router.get('/store-notice/admin', requireAuth, async function(req, res) {
  res.set('Cache-Control', 'no-store');
  try { res.json(await getNotice({ fresh: true })); }
  catch { res.status(503).json({ error: 'Could not load store notice.' }); }
});

router.put('/store-notice/admin', requireAuth, async function(req, res) {
  res.set('Cache-Control', 'no-store');
  let notice;
  try { notice = validateNotice(req.body); }
  catch (err) { return res.status(400).json({ error: err.message }); }
  try { res.json(await saveNotice(notice)); }
  catch { res.status(503).json({ error: 'Could not save store notice. Please retry.' }); }
});

// GET /api/settings — public; the storefront reads the editable site settings
// (welcome offer, business details). All fields are public by design.
router.get('/', function(req, res) {
  res.set('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
  res.json(getSiteSettings());
});

// PUT /api/settings — admin only; edit the settings.
router.put('/', requireAuth, async function(req, res) {
  try {
    res.json(await saveSiteSettings(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
