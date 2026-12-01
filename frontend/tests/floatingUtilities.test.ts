import { describe, it, expect } from 'vitest';

// §54: one floating utility only, and none of them may cover Add to Bag or the
// mobile sticky CTA. On a product page the bottom edge already belongs to
// StickyBuyBar, so the floating cart is a second cart control on the same
// screen — the chat bubble makes three.
//
// The rule is a path test, kept here rather than inline so the locale case is
// pinned: /de/product/... is still a product page, and a naive startsWith
// check on '/product' would show the bar on every localised PDP.
const isProductPage = (p: string) => /^\/(?:[a-z]{2}\/)?product\//.test(p || '');

describe('floating cart suppression', () => {
  it('hides on a product page', () => {
    expect(isProductPage('/product/silk-robe')).toBe(true);
  });

  it('hides on a localised product page too', () => {
    for (const l of ['de', 'fr', 'it', 'es']) {
      expect(isProductPage(`/${l}/product/silk-robe`), l).toBe(true);
    }
  });

  it('shows everywhere else, including pages whose name starts the same way', () => {
    for (const p of ['/', '/shop', '/collections/the-bridal-edit', '/journal', '/products', '/de/shop', '']) {
      expect(isProductPage(p), p).toBe(false);
    }
  });
});

// When fixed shopping and consent bars appear, other bottom-edge controls
// must read their published heights to avoid covering purchase actions.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..');
const GLOBALS = join(ROOT, 'app', 'globals.css');

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) cssFiles(p, out);
    else if (e.name.endsWith('.css') && p !== GLOBALS) out.push(p);
  }
  return out;
}

describe('bottom-edge clearance tokens', () => {
  const globals = readFileSync(GLOBALS, 'utf8');
  const sheets = cssFiles(ROOT).map(p => readFileSync(p, 'utf8'));
  const elsewhere = sheets.join('\n');

  // Every clearance token globals.css publishes, by name.
  const declared = [...globals.matchAll(/^\s*(--[a-z-]+-(?:bar|buy|widget)-h)\s*:/gm)]
    .map(m => m[1]);

  it('publishes the consent and sticky purchase bar heights', () => {
    expect(declared).toEqual(expect.arrayContaining(['--cookie-bar-h', '--sticky-buy-h']));
  });

  it('has a reader outside globals.css for every one of them', () => {
    for (const token of declared) {
      expect(elsewhere.includes(`var(${token}`), `${token} is declared but nothing reads it`).toBe(true);
    }
  });

  it('keeps the contact bubble sized from the token, not from a number', () => {
    const widget = readFileSync(join(ROOT, 'components', 'ContactWidget.module.css'), 'utf8');
    const from = widget.indexOf('.trigger {');
    const block = widget.slice(from, widget.indexOf('}', from));
    expect(block).toContain('width: var(--contact-widget-size)');
    expect(block).toContain('height: var(--contact-widget-size)');
  });
});

describe('homepage first-screen clearance', () => {
  it('reserves the fixed masthead including the measured announcement height', () => {
    const globals = readFileSync(GLOBALS, 'utf8');
    const header = readFileSync(join(ROOT, 'components', 'SiteHeader.tsx'), 'utf8');
    expect(globals).toMatch(/\.shopContent\s*\{[^}]*padding-top:\s*calc\(var\(--announcement-h\) \+ var\(--nav-h\)\)/);
    expect(globals).toMatch(/\.shopContent\[data-bar='off'\]\s*\{[^}]*--announcement-h:\s*0px/);
    expect(globals).toMatch(/--announcement-h:\s*var\(--measured-announcement-h,/);
    expect(header).toMatch(/setProperty\('--measured-announcement-h'/);
  });

  it('keeps both mobile cover layouts in the document flow', () => {
    for (const path of ['app/(shop)/page.module.css', 'components/BrandIntroduction.module.css']) {
      const css = readFileSync(join(ROOT, path), 'utf8');
      expect(css).not.toMatch(/(?:min-)?height\s*:[^;}]*100[lsd]?vh/);
    }
  });
});

// ── Reduced motion is handled once, globally ──────────────────────────────
//
// Twenty-four stylesheets animate something; ten honoured the preference. The
// per-file opt-in had been missed fourteen times, which is what a per-file
// opt-in does. A visitor who has told their operating system that motion makes
// them ill was still getting scroll reveals, shimmering skeletons and a looping
// ribbon.
describe('reduced motion', () => {
  const globals = readFileSync(GLOBALS, 'utf8');

  it('neutralises animation and transition for everything, not just one selector', () => {
    const block = globals.slice(globals.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/\*,\s*\n\s*\*::before,\s*\n\s*\*::after/);
    expect(block).toContain('animation-duration');
    expect(block).toContain('transition-duration');
  });

  it('uses a near-zero duration rather than none', () => {
    // `animation: none` cancels without firing transitionend/animationend, and
    // components that wait on those events would hang.
    const block = globals.slice(globals.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/animation-duration:\s*0\.01ms/);
  });
});

// ── Nothing floats over the first screen ──────────────────────────────────
//
// The homepage opened with two fixed utilities on it: the contact bubble
// bottom-left and the Google Customer Reviews badge bottom-right, bracketing
// "Shop the collection" before the visitor had decided she was interested. The
// badge is mounted in the Footer, which reads as harmless until you remember
// that Google's own CSS fixes it to a corner — "in the footer" means "over the
// hero".
//
// Both wait for a sign of engagement now. The rule is easy to forget when a
// third utility is added, and the cost lands on the one screen every visitor
// sees and nobody chose.
describe('floating utilities defer to the first screen', () => {
  // GoogleReviewsBadge is deliberately unmounted (removed from Footer.tsx), so
  // it is listed here still: it keeps its deferral, and if it is ever put back
  // it comes back deferred rather than opening the site again. Checking a file
  // nothing renders is cheap; forgetting the rule on restore is not.
  const FLOATING = ['ContactWidget.tsx', 'GoogleReviewsBadge.tsx'];

  it('holds every floating utility back until the visitor engages', () => {
    const eager = FLOATING.filter(name => {
      const src = readFileSync(join(ROOT, 'components', name), 'utf8');
      // A CALL, not the import — deleting the call leaves the import behind.
      return !/useDeferredReveal\s*\(/.test(src);
    });
    expect(eager, 'these appear on the first screen, over the hero').toEqual([]);
  });
});
