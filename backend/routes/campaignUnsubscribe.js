const express = require('express');
const EmailActivity = require('../models/EmailActivity');
const { verify } = require('../utils/unsubscribeSign');
const { KEY, suppressCampaignEmail } = require('../services/emailCampaigns');

const router = express.Router();

function reference(req) {
  const { id, sig } = req.query;
  return typeof id === 'string' && /^[a-f0-9]{24}$/.test(id) && verify(id, sig, 'campaign-email') ? { id, sig } : null;
}

router.get('/', (req, res) => {
  const ref = reference(req);
  if (!ref) return res.status(403).send('This unsubscribe link is invalid.');
  res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer').type('html').send(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Unsubscribe from SILKILINEN</title><main style="max-width:480px;margin:12vh auto;padding:24px;font-family:Georgia">' +
    '<h1>Unsubscribe from SILKILINEN offers</h1><p>You can still receive updates about your orders.</p>' +
    '<form method="post" action="?id=' + ref.id + '&amp;sig=' + ref.sig + '"><button type="submit">Unsubscribe</button></form></main></html>',
  );
});

router.post('/', async (req, res) => {
  const ref = reference(req);
  if (!ref) return res.status(403).send('This unsubscribe link is invalid.');
  const job = await EmailActivity.findOne({ _id: ref.id, key: KEY }).select('recipient recipientDigest').lean();
  if (job) await suppressCampaignEmail(job.recipient, job.recipientDigest);
  if (req.get('Accept')?.includes('text/html')) return res.redirect(303, require('../config/site').siteUrl('/unsubscribe?status=success'));
  res.status(200).type('text/plain').send('Unsubscribed');
});

module.exports = router;
