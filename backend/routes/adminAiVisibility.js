'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { aiLimit } = require('../middleware/rateLimiters');
const AiVisibility = require('../models/AiVisibility');
const { startRun, PROMPTS, providerStatus } = require('../services/aiVisibility');

router.use(requireAuth);

// GET / — latest run + a short history for the trend line.
router.get('/', async (req, res) => {
  try {
    const fields = 'runAt completedAt status benchmark provider visibility mentions citations queries byProvider note';
    const providers = providerStatus();
    const [recent, ...latest] = await Promise.all([
      AiVisibility.find({}).sort({ runAt: -1 }).limit(10).select(fields).lean(),
      ...Object.keys(providers).map(provider => AiVisibility.findOne({ provider, status: 'completed' }).sort({ runAt: -1 }).select(fields).lean()),
    ]);
    const runs = [...new Map([...recent, ...latest.filter(Boolean)].map(run => [String(run._id), run])).values()]
      .sort((a, b) => b.runAt - a.runAt);
    res.json({
      providers,
      promptCount: PROMPTS.length,
      now: Date.now(),
      runs,
    });
  } catch (err) {
    console.error('[ai-visibility] list:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /run — start a visibility check (background; poll GET /:id).
router.post('/run', aiLimit, async (req, res) => {
  try {
    const provider = req.body?.provider;
    const providers = providerStatus();
    if (typeof provider !== 'string' || !Object.hasOwn(providers, provider)) return res.status(400).json({ error: 'Choose a supported provider.' });
    if (!providers[provider]) return res.status(503).json({ error: 'This provider is not configured.' });
    const run = await startRun({ provider, triggeredBy: req.user?.email || 'admin' });
    res.status(202).json(run);
  } catch (err) {
    console.error('[ai-visibility] run:', err.message);
    res.status(503).json({ error: 'Could not start the check. Try again.' });
  }
});

// GET /:id — one full run, including per-query results.
router.get('/:id', async (req, res) => {
  try {
    const run = await AiVisibility.findById(req.params.id).lean();
    if (!run) return res.status(404).json({ error: 'Not found' });
    res.json(run);
  } catch (err) {
    console.error('[ai-visibility] get:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
