require('dotenv').config();

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('FATAL: JWT_SECRET must be set to a strong random value (>=32 chars).');
  process.exit(1);
}

if (!process.env.DEEPSEEK_API_KEY) {
  console.warn('[warning] DEEPSEEK_API_KEY not set — AI SEO generation will fail until it is configured.');
}

// Without the webhook secret, every Stripe webhook fails signature verification
// and orders are NEVER created — a silent, total checkout outage. Surface it at
// boot rather than discovering it via missing orders.
if (process.env.NODE_ENV === 'production' && !process.env.STRIPE_WEBHOOK_SECRET) {
  console.error('FATAL: STRIPE_WEBHOOK_SECRET must be set in production — orders cannot be created without it.');
  process.exit(1);
}

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { isSilkilinenVercelDeployment } = require('./utils/corsOrigins');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
const pinoHttp = require('pino-http');
const productRoutes = require('./routes/products');
const adminProductsRoutes = require('./routes/adminProducts');
const authRoutes = require('./routes/auth');
const ordersRoutes = require('./routes/orders');
const usersRoutes = require('./routes/users');
const reviewsRoutes = require('./routes/reviews');
const adminReviewsRoutes = require('./routes/adminReviews');
const newsletterRoutes = require('./routes/newsletter');
const contactRoutes = require('./routes/contact');
const aiModelsRoutes = require('./routes/aiModels');
const aiPhotosRoutes = require('./routes/aiPhotos');
const customersRoutes = require('./routes/customers');
const promoCodesRoutes = require('./routes/promoCodes');
const contentRoutes = require('./routes/content');
const categoriesRoutes = require('./routes/categories');
const adminCategoriesRoutes = require('./routes/adminCategories');
const siteAuditRoutes = require('./routes/siteAudit');
const insightsRoutes = require('./routes/insights');
const adminHealthRoutes = require('./routes/adminHealth');
const adminSeoHealthRoutes = require('./routes/adminSeoHealth');
const adminAdvisorRoutes = require('./routes/adminAdvisor');
const adminGoogleOAuthRoutes = require('./routes/adminGoogleOAuth');
const trackRoutes = require('./routes/track');
const adminDashboardRoutes = require('./routes/adminDashboard');
const collectionsRoutes = require('./routes/collections');
const adminCollectionsRoutes = require('./routes/adminCollections');
const bundlesRoutes = require('./routes/bundles');
const adminBundlesRoutes = require('./routes/adminBundles');
const cartRoutes = require('./routes/cart');
const { checkoutRouter, webhookRouter } = require('./routes/checkoutV2');
const { router: campaignsRouter } = require('./routes/campaigns');
const marketingDashboardRouter = require('./routes/marketingDashboard');
const pinStudioRouter = require('./routes/pinStudio');
const adminCustomersRouter = require('./routes/adminCustomers');
const journalRouter = require('./routes/journal');
const adminJournalRouter = require('./routes/adminJournal');
const instagramRouter = require('./routes/instagram');
const adminFinanceRouter = require('./routes/adminFinance');
const adminSocialRouter = require('./routes/adminSocial');
const socialRouter = require('./routes/social');
const adminSocialAssetsRouter = require('./routes/adminSocialAssets');
const adminShippingRouter = require('./routes/adminShipping');
const adminMaintenanceRouter = require('./routes/adminMaintenance');
const adminAnalystRouter = require('./routes/adminAnalyst');
const adminTodayRouter = require('./routes/adminToday');
const adminSearchRouter = require('./routes/adminSearch');
const adminGrowthRouter = require('./routes/adminGrowth');
const adminMarketingCoordinatorRouter = require('./routes/adminMarketingCoordinator');
const { runGrowthEngine } = require('./services/growthEngine');
const { runChiefIfDue } = require('./services/chiefOfStaff');
const { scanIfDue: scanCompetitorsIfDue } = require('./services/competitorIntel');
const { weeklyCoordinator } = require('./services/marketingCoordinator');
const { loadShippingOverrides } = require('./services/shipping');
const cartRecoveryRouter = require('./routes/cartRecovery');
const { processCartRecovery } = require('./services/cartRecovery');
const { processWishlistReminders } = require('./services/wishlistReminders');
const { runAdvisorDigest } = require('./services/advisorDigest');
const { processReviewRequests } = require('./services/reviewRequests');
const { queueSilkCareFollowUps } = require('./services/silkCareFollowUp');
const { withCronLock } = require('./services/cronLock');

const app = express();

// Trust Railway's reverse proxy so express-rate-limit can read X-Forwarded-For.
// Integer 1 = trust exactly one proxy hop; avoids IP spoofing via forged headers.
app.set('trust proxy', 1);
// Same reasoning as poweredByHeader on the frontend: X-Powered-By names the
// stack for anyone probing for known CVEs.
app.disable('x-powered-by');

app.use(helmet({
  // Stronger HSTS — Lighthouse Best-Practices flagged the default as weak.
  // 2-year max-age + includeSubDomains + preload is the level Google's
  // HSTS preload list and the Lighthouse audit both want to see.
  strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true, preload: true },
  // The default helmet CSP is overly strict for an API; the frontend
  // serves the storefront HTML, so the API doesn't need its own CSP.
  contentSecurityPolicy: false,
  // Don't isolate cross-origin requests — Stripe + Cloudinary + Gemini
  // all need to talk to this API, and the frontend lives on a different
  // origin. CORS already handles the real boundary.
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// ── The API host is not a website ─────────────────────────────────────────
//
// api.silkilinen.com is a SUBDOMAIN of silkilinen.com, so the Search Console
// DOMAIN property covers it — which is why that property reports pages the
// https://www.silkilinen.com URL-prefix property cannot see. Nothing here has
// ever told a crawler anything: the frontend's robots.txt is served by Next on
// www and says nothing about this host, and there is no <head> to put a meta
// tag in, because JSON has no head.
//
// A noindex HEADER rather than a robots.txt Disallow, for the same reason the
// storefront's private routes use a meta tag (see frontend checkout/layout.tsx):
// a disallowed URL can still be listed with no snippet, and — the part that
// matters for anything ALREADY indexed — Google cannot read a directive on a
// page it is forbidden to fetch. Crawlable + noindex is what removes them.
// Tighten to a Disallow only once Search Console shows the API URLs gone.
//
// /feed is exempt on purpose: it is the Pinterest product feed, which is
// ingested rather than browsed. Never hand a robots directive to a channel
// whose job is to pull the catalogue.
app.use(function (req, res, next) {
  if (!req.path.startsWith('/feed')) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// Explicit rather than a 404. It ALLOWS crawling deliberately — the header
// above is the directive, and it only works if the crawler is let in to read it.
app.get('/robots.txt', function (req, res) {
  res.type('text/plain').send('User-agent: *\nAllow: /\n');
});

// Request-scoped structured logging. Every request gets a unique id and a
// JSON log line on completion with method/path/status/duration. Inside
// handlers, req.log.{info,warn,error}() attaches the request id. Existing
// console.log calls in routes are left untouched — they will surface as
// regular lines in stdout and can be migrated incrementally.
app.use(pinoHttp({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
  // Skip the noisy /health endpoint and serverless cold-start probes.
  autoLogging: {
    ignore: req => req.url === '/' || req.url === '/api/admin/health',
  },
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    censor: '[redacted]',
  },
}));

console.log('[boot] routes: admin/health, admin/dashboard, admin/site-audit, admin/insights, track');

// Production origins should come from CORS_ORIGINS (comma-separated).
// Localhost is allowed unconditionally only in non-production so dev keeps
// working. FRONTEND_URL is honoured for backwards-compat.
const envOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const devOrigins = process.env.NODE_ENV === 'production'
  ? []
  : ['http://localhost:3000', 'http://localhost:3001'];
const ALLOWED_ORIGINS = [
  ...devOrigins,
  ...envOrigins,
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
];
if (process.env.NODE_ENV === 'production' && ALLOWED_ORIGINS.length === 0) {
  console.error('FATAL: CORS_ORIGINS or FRONTEND_URL must be set in production.');
  process.exit(1);
}

app.use(cors({
  origin: function(origin, callback) {
    // Allow requests with no origin (e.g. curl, Stripe webhooks, same-origin)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    if (process.env.NODE_ENV === 'production' && isSilkilinenVercelDeployment(origin)) return callback(null, true);
    callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
  // Permit the CSRF header on preflight responses.
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Requested-With'],
}));
app.use(cookieParser());

// Webhook must be before express.json() — Stripe needs the raw request body
app.use('/api/webhook', webhookRouter);

app.use(express.json());

// Strip Mongo operator/dotted keys from every JSON body — neutralises the
// NoSQL operator-injection class (e.g. {"token":{"$gt":""}}) before it reaches
// any query. Runs right after the body is parsed, before any route.
app.use(require('./middleware/sanitize').sanitizeBody);

// Rate-limit floor for every API route, before any of them run. Per-route
// limiters (checkout, AI, email) stay in place and bind tighter.
app.use('/api', require('./middleware/rateLimiters').globalLimit);

// CSRF defence: require a custom header on every write. See middleware/csrf.js.
const { csrf } = require('./middleware/csrf');
app.use(csrf);
app.use('/api/v2/checkout', checkoutRouter);
app.use('/api/products', productRoutes);
app.use('/feed', require('./routes/feed')); // public product feed for Pinterest / Google / Meta
app.use('/api/admin/products', adminProductsRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/reviews', reviewsRoutes);
app.use('/api/admin/reviews', adminReviewsRoutes);
app.use('/api/newsletter', newsletterRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/ai-models', aiModelsRoutes);
app.use('/api/ai-photos', aiPhotosRoutes);
app.use('/api/customers', customersRoutes);
app.use('/api/promo-codes', promoCodesRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/settings', require('./routes/settings'));
app.use('/api/page-seo', require('./routes/pageSeo'));
app.use('/api/admin/page-seo', require('./routes/adminPageSeo'));
app.use('/api/faq', require('./routes/faq'));
app.use('/api/size-chart', require('./routes/sizeChart'));
app.use('/api/shipping', require('./routes/shipping'));
app.use('/api/categories', categoriesRoutes);
app.use('/api/admin/categories', adminCategoriesRoutes);
app.use('/api/admin/site-audit', siteAuditRoutes);
app.use('/api/admin/insights', insightsRoutes);
app.use('/api/admin/health', adminHealthRoutes);
app.use('/api/admin/seo-health', adminSeoHealthRoutes);
app.use('/api/admin/bot-traffic', require('./routes/adminBotTraffic'));
app.use('/api/admin/seo-base', require('./routes/adminSeoBase'));
app.use('/api/admin/manual-ai', require('./routes/adminManualAi'));
app.use('/api/admin/ai-visibility', require('./routes/adminAiVisibility'));
app.use('/api/admin/translations', require('./routes/adminTranslations'));
app.use('/api/admin/advisor', adminAdvisorRoutes);
app.use('/api/admin/vercel-analytics', require('./routes/adminVercelAnalytics'));
app.use('/api/admin/google/search-console', adminGoogleOAuthRoutes);
app.use('/api/admin/dashboard', adminDashboardRoutes);
app.use('/api/track', trackRoutes);
app.use('/api/rates', require('./routes/rates'));
app.use('/api/collections', collectionsRoutes);
app.use('/api/admin/collections', adminCollectionsRoutes);
app.use('/api/bundles', bundlesRoutes);
app.use('/api/admin/bundles', adminBundlesRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/admin/campaigns', campaignsRouter);
app.use('/api/admin/marketing', marketingDashboardRouter);
app.use('/api/admin/pin-studio', pinStudioRouter);
app.use('/api/admin/customers', adminCustomersRouter);
app.use('/api/admin/wishlist', require('./routes/adminWishlist'));
app.use('/api/admin/emails', require('./routes/adminEmails'));
app.use('/api/admin/email-campaigns', require('./routes/adminEmailCampaigns'));
app.use('/api/admin/email-inbox', require('./routes/adminEmailInbox'));
app.use('/api/campaign-unsubscribe', require('./routes/campaignUnsubscribe'));
app.use('/api/journal', journalRouter);
app.use('/api/admin/journal', adminJournalRouter);
app.use('/api/instagram', instagramRouter);
app.use('/api/admin/finance', adminFinanceRouter);
app.use('/api/admin/social', adminSocialRouter);
app.use('/api/social', socialRouter);
app.use('/api/admin/social-assets', adminSocialAssetsRouter);
app.use('/api/admin/shipping-rates', adminShippingRouter);
app.use('/api/admin/maintenance', adminMaintenanceRouter);
app.use('/api/admin/analyst', adminAnalystRouter);
app.use('/api/admin/today', adminTodayRouter);
app.use('/api/admin/search', adminSearchRouter);
app.use('/api/admin/growth', adminGrowthRouter);
app.use('/api/admin/marketing-coordinator', adminMarketingCoordinatorRouter);
app.use('/api/admin/atelier', require('./routes/adminAtelier'));
app.use('/api/admin/memory', require('./routes/adminMemory'));
app.use('/api/admin/connections', require('./routes/adminConnections'));
app.use('/api/cart-recovery', cartRecoveryRouter);
app.use('/api/stock-notify', require('./routes/stockNotify'));

mongoose.connect(process.env.MONGODB_URI)
  .then(function() {
    console.log('Connected to MongoDB');
    // Repair historical guest orders and retry any later failed customer synchronization.
    // Bounded, idempotent, no emails/payments; a failed run never prevents serving checkout.
    const syncCustomers = () => require('./services/customerOrders').reconcileCustomerOrders()
      .then(r => { if (r.scanned) console.log('[customer-sync]', JSON.stringify(r)); })
      .catch(err => console.error('[customer-sync] retry scheduled', err.code || err.name));
    syncCustomers();
    const customerSyncTimer = setInterval(syncCustomers, 60 * 1000);
    customerSyncTimer.unref();

    // Pull admin-edited shipping-rate overrides into the in-memory cache so
    // checkout reads stay synchronous. Non-fatal — defaults apply if it fails.
    loadShippingOverrides();
    require('./services/siteSettings').loadSiteSettings();
    require('./services/faq').loadFaq();
    require('./services/sizeChart').loadSizeChart();
    require('./services/pageSeo').loadPageSeo();
    // Idempotent: make sure the optional hero-video content key exists so it
    // shows up in Site Content without needing a manual re-seed.
    require('./models/SiteContent').updateOne(
      { key: 'homepage_hero_video' },
      { $setOnInsert: { type: 'video', section: 'homepage', label: 'Hero Video (optional)', order: 1.5, value: '', active: true } },
      { upsert: true }
    ).catch(err => console.error('[ensure hero_video]', err.message));
    // Backfill slugs for any product that predates slug generation, so every
    // product has a clean, unique URL.
    (async () => {
      const Product = require('./models/Product');
      const { slugify } = require('./utils/slug');
      const missing = await Product.find({ $or: [{ slug: { $exists: false } }, { slug: null }, { slug: '' }] }).select('name').lean();
      for (const p of missing) {
        let base = slugify(p.name) || `product-${p._id}`, slug = base, n = 2;
        while (await Product.exists({ slug, _id: { $ne: p._id } })) slug = `${base}-${n++}`;
        await Product.updateOne({ _id: p._id }, { slug });
      }
      if (missing.length) console.log(`[slug-backfill] set slugs for ${missing.length} product(s)`);
    })().catch(err => console.error('[slug-backfill]', err.message));
  })
  .catch(function(err) {
    // Fail fast: don't accept traffic with no database (would just 500).
    console.error('FATAL: MongoDB connection error:', err);
    process.exit(1);
  });

app.get('/', function(req, res) {
  res.send('Silkilinen backend is running');
});

// Multer errors arrive through next(err) during multipart parsing, so the
// route handler's try/catch never sees them. Map the common ones to clear
// 413/400 responses so the admin UI can show a useful toast instead of
// the generic "Internal server error" the backstop would otherwise emit.
const MULTER_MAX_MB = 25;
// eslint-disable-next-line no-unused-vars
app.use(function(err, req, res, next) {
  if (err && err.name === 'MulterError') {
    const map = {
      LIMIT_FILE_SIZE:      { status: 413, msg: `File too large. Max ${MULTER_MAX_MB} MB per image — re-export at a smaller size and try again.` },
      LIMIT_FILE_COUNT:     { status: 413, msg: 'Too many files at once. Upload in smaller batches.' },
      LIMIT_UNEXPECTED_FILE:{ status: 400, msg: `Unexpected field "${err.field}". Use the upload form.` },
      LIMIT_PART_COUNT:     { status: 413, msg: 'Too many parts in upload.' },
    };
    const out = map[err.code] || { status: 400, msg: `Upload rejected: ${err.message}` };
    return res.status(out.status).json({ error: out.msg });
  }
  next(err);
});

// Backstop error middleware. Existing route handlers still have their own
// try/catch blocks with bespoke status codes — this catches anything they
// miss (uncaught throws, sync errors, future routes that forget try/catch)
// and prevents stack traces leaking through Express's default handler.
// eslint-disable-next-line no-unused-vars
app.use(function(err, req, res, next) {
  const log = req.log || console;
  log.error({ err, path: req.path, method: req.method }, 'unhandled');
  if (res.headersSent) return;
  const status = err.status || err.statusCode || 500;
  const message = err.expose ? err.message : 'Internal server error';
  res.status(status).json({ error: message });
});

const PORT = process.env.PORT || 3000;

let cartRecoveryStartTimeout = null;
let cartRecoveryInterval = null;
let advisorDigestStartTimeout = null;
let advisorDigestInterval = null;
let reviewRequestsStartTimeout = null;
let reviewRequestsInterval = null;
let growthEngineStartTimeout = null;
let growthEngineInterval = null;
let chiefStartTimeout = null;
let chiefInterval = null;
let coordinatorStartTimeout = null;
let coordinatorInterval = null;
let competitorScanStartTimeout = null;
let competitorScanInterval = null;
let cacheRefreshInterval = null;
let emailFollowUpInterval = null;

// These crons run as in-process timers. If Railway runs more than one web
// instance, every instance would fire every cron — doubling AI spend and racing
// the lastRun guards. withCronLock(name, ttl, fn) ensures only one instance runs
// a given job per window. TTL (15 min) is comfortably shorter than every job's
// interval (≥1h) yet long enough to cover a run; jobs' own cadence guards /
// idempotency handle the next window. Returns undefined when the lock was held
// elsewhere (run skipped), so result handlers guard for that.
const LOCK_TTL = 15 * 60 * 1000;

const server = app.listen(PORT, function() {
  console.log('Server running on port ' + PORT);

  // Cross-instance cache freshness — admin edits refresh only the editing
  // instance's in-memory cache (+ DB). Re-pull the DB-backed caches every minute
  // so other instances converge within a bounded window instead of serving stale
  // settings/shipping/faq/size-chart/page-SEO until a redeploy.
  const refreshCaches = () => {
    const tasks = [
      loadShippingOverrides,
      require('./services/siteSettings').loadSiteSettings,
      require('./services/faq').loadFaq,
      require('./services/sizeChart').loadSizeChart,
      require('./services/pageSeo').loadPageSeo,
    ];
    for (const task of tasks) {
      Promise.resolve().then(task).catch(err => console.error('[cache-refresh]', err.message));
    }
  };
  cacheRefreshInterval = setInterval(refreshCaches, 60 * 1000);
  emailFollowUpInterval = setInterval(() => {
    if (mongoose.connection.readyState !== 1) return;
    require('./services/emailFollowUps').processEmailFollowUps()
      .catch(err => console.error('[email-follow-up] run failed:', err.code || err.name));
  }, 60 * 1000);

  // Cart recovery cron — runs every hour. First run after 5 min to allow DB to settle.
  cartRecoveryStartTimeout = setTimeout(function() {
    // Back-in-stock notices ride the same tick: both ask "has the world changed
    // since we last looked?" and neither is urgent to the minute.
    const runStock = () => withCronLock('stockNotify', LOCK_TTL,
      require('./services/stockNotify').processStockNotifications)
      .catch(err => console.error('[stockNotify] run failed:', err.message));
    const runWishlist = () => withCronLock('wishlistReminder', LOCK_TTL, processWishlistReminders)
      .catch(err => console.error('[wishlist-reminder] run failed:', err.message));
    const run = () => (runStock(), runWishlist(), withCronLock('cartRecovery', LOCK_TTL, processCartRecovery))
      .catch(err => console.error('[cart-recovery]', err));
    run();
    cartRecoveryInterval = setInterval(run, 60 * 60 * 1000);
  }, 5 * 60 * 1000);

  // Advisor digest — checks daily, but runAdvisorDigest only actually emails
  // once every 7 days (cadence enforced via SystemState, so restarts can't
  // skip or double-send). First check 10 min after boot. No-op until
  // RESEND_API_KEY + ADMIN_EMAIL are set.
  advisorDigestStartTimeout = setTimeout(function() {
    const run = () => withCronLock('advisorDigest', LOCK_TTL, runAdvisorDigest)
      .catch(err => console.error('[advisor-digest]', err));
    run();
    advisorDigestInterval = setInterval(run, 24 * 60 * 60 * 1000);
  }, 10 * 60 * 1000);

  // Delivery check-ins become due 21 days after dispatch. The hourly check
  // shares the order-level send claim with the admin and CLI.
  reviewRequestsStartTimeout = setTimeout(function() {
    const run = () => withCronLock('reviewRequests', LOCK_TTL, async () => {
      const result = await processReviewRequests({ send: true });
      await queueSilkCareFollowUps();
      return result;
    })
      .then(r => { if (r && r.sent) console.log(`[review-requests] sent ${r.sent} of ${r.eligible} eligible`); })
      .catch(err => console.error('[review-requests]', err));
    run();
    reviewRequestsInterval = setInterval(run, 60 * 60 * 1000);
  }, 15 * 60 * 1000);

  // Growth Engine — the autonomous marketing pulse. Checks every 6h which
  // specialist agents (content writer, social drafter, newsletter, watchdog)
  // are due per their own cadence and runs only those; everything public is
  // created as a draft for founder approval. First pulse 20 min after boot.
  growthEngineStartTimeout = setTimeout(function() {
    const pulse = () => withCronLock('growthEngine', LOCK_TTL, runGrowthEngine)
      .then(r => { if (r && r.ran.length) console.log(`[growth] pulsed: ${r.ran.join(', ')} (${r.actionCount} actions)`); })
      .catch(err => console.error('[growth]', err));
    pulse();
    growthEngineInterval = setInterval(pulse, 6 * 60 * 60 * 1000);
  }, 20 * 60 * 1000);

  // Chief of Staff — the brain. Checks every 6h but only writes a new weekly
  // co-CEO brief when 7 days have passed (runChiefIfDue guards the cadence).
  // First check 25 min after boot, just after the engine's first pulse so the
  // brief can reflect fresh agent activity.
  chiefStartTimeout = setTimeout(function() {
    const think = () => withCronLock('chief', LOCK_TTL, runChiefIfDue)
      .then(r => { if (r && r.ran) console.log('[chief] weekly brief written'); })
      .catch(err => console.error('[chief]', err));
    think();
    chiefInterval = setInterval(think, 6 * 60 * 60 * 1000);
  }, 25 * 60 * 1000);

  // Marketing Coordinator — the team lead. Checks every 6h but only writes a new
  // unified weekly plan when 7 days have passed (weeklyCoordinator guards the
  // cadence). First check 30 min after boot, after the Chief's brief so the plan
  // can build on the week's read.
  coordinatorStartTimeout = setTimeout(function() {
    const plan = () => withCronLock('marketingCoordinator', LOCK_TTL, weeklyCoordinator)
      .then(r => { if (r && r.ran && r.plan) console.log('[coordinator] weekly plan written'); })
      .catch(err => console.error('[coordinator]', err));
    plan();
    coordinatorInterval = setInterval(plan, 6 * 60 * 60 * 1000);
  }, 30 * 60 * 1000);

  // Competitor intelligence — re-scrapes the rival set weekly (scanIfDue guards
  // the 7-day cadence so restarts don't re-scan). Checks daily; first check 35
  // min after boot. No-op until there are competitors with domains.
  competitorScanStartTimeout = setTimeout(function() {
    const scan = () => withCronLock('competitorScan', LOCK_TTL, scanCompetitorsIfDue)
      .then(r => { if (r && r.ran) console.log(`[competitors] weekly scan: ${r.ok}/${r.scanned}`); })
      .catch(err => console.error('[competitors]', err));
    scan();
    competitorScanInterval = setInterval(scan, 24 * 60 * 60 * 1000);
  }, 35 * 60 * 1000);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] received ${signal}, draining...`);

  if (cacheRefreshInterval) clearInterval(cacheRefreshInterval);
  if (emailFollowUpInterval) clearInterval(emailFollowUpInterval);
  if (cartRecoveryStartTimeout) clearTimeout(cartRecoveryStartTimeout);
  if (cartRecoveryInterval) clearInterval(cartRecoveryInterval);
  if (advisorDigestStartTimeout) clearTimeout(advisorDigestStartTimeout);
  if (advisorDigestInterval) clearInterval(advisorDigestInterval);
  if (reviewRequestsStartTimeout) clearTimeout(reviewRequestsStartTimeout);
  if (reviewRequestsInterval) clearInterval(reviewRequestsInterval);
  if (competitorScanStartTimeout) clearTimeout(competitorScanStartTimeout);
  if (competitorScanInterval) clearInterval(competitorScanInterval);
  if (growthEngineStartTimeout) clearTimeout(growthEngineStartTimeout);
  if (growthEngineInterval) clearInterval(growthEngineInterval);
  if (chiefStartTimeout) clearTimeout(chiefStartTimeout);
  if (chiefInterval) clearInterval(chiefInterval);
  if (coordinatorStartTimeout) clearTimeout(coordinatorStartTimeout);
  if (coordinatorInterval) clearInterval(coordinatorInterval);

  // Hard exit if graceful drain stalls (e.g. hung Mongo or stuck request).
  const hardExit = setTimeout(() => {
    console.error('[shutdown] graceful drain timed out, forcing exit');
    process.exit(1);
  }, 10000);
  hardExit.unref();

  server.close(async () => {
    try {
      await mongoose.connection.close();
      console.log('[shutdown] clean exit');
      process.exit(0);
    } catch (err) {
      console.error('[shutdown] error closing mongo:', err.message);
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Node kills the process on an unhandled rejection, and without these the only
// trace is Railway restarting for no stated reason. Crashing is the RIGHT
// behaviour — process state after an unhandled throw is untrustworthy, and
// Railway restarts us — but it has to be loud, or a recurring fault looks like
// random downtime.
//
// The rejection path drains gracefully so in-flight requests (a checkout
// mid-confirm) are not cut off. The uncaughtException path does not: by
// definition something escaped every handler, so the safe move is to log and
// go, not to keep serving from a process we cannot reason about.
process.on('unhandledRejection', (reason) => {
  const detail = reason instanceof Error ? `${reason.message}\n${reason.stack}` : String(reason);
  console.error('[fatal] unhandled promise rejection:', detail);
  shutdown('unhandledRejection');
});

process.on('uncaughtException', (err) => {
  console.error('[fatal] uncaught exception:', err.message, '\n', err.stack);
  process.exit(1);
});
