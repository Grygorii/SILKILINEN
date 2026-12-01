import { afterEach, describe, it, expect, vi } from 'vitest';
import { Children, isValidElement } from 'react';
import Home from '@/app/(shop)/page';
import NewArrivals from '@/components/NewArrivals';
import BrandIntroduction from '@/components/BrandIntroduction';
import ShippingMap from '@/components/ShippingMap';
import CategoryTiles from '@/components/CategoryTiles';
import FeaturedCollections from '@/components/FeaturedCollections';
import type { ProductCardData } from '@/components/ProductCard';
import { readFileSync } from 'node:fs';
const read = (path: string) => readFileSync(path, 'utf8');

describe('mobile-first storefront refinement', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function homepageSections(products: ProductCardData[]) {
    vi.stubGlobal('fetch', async (input: string) => {
      if (input.includes('/api/products?')) return Response.json(products);
      if (input.includes('/api/reviews?')) return Response.json([]);
      return Response.json({});
    });
    const main = await Home();
    return Children.toArray(main.props.children).filter(isValidElement<{ lead?: boolean }>);
  }

  const scarf: ProductCardData = {
    _id: '6a0876441888fda0392df21a',
    name: 'Grand Tour scarf', price: 120,
    images: [{ url: 'https://res.cloudinary.com/test/image/upload/portrait.jpg', isPrimary: true }],
  };

  it('leads with the current campaign and places shoppable pieces before delivery and brand details', async () => {
    const sections = await homepageSections([scarf]);
    expect(sections.map(section => section.type)).toEqual([
      'section', NewArrivals, ShippingMap, FeaturedCollections, CategoryTiles, BrandIntroduction,
    ]);
    expect(sections.at(-1)?.props.lead).toBeFalsy();
    expect(read('components/Footer.tsx')).toContain('<NewsletterBand');
  });

  it.each([
    { name: 'no flagged items', products: [] },
    { name: 'another flagged item', products: [{ ...scarf, _id: 'another-product' }] },
    { name: 'no campaign portrait', products: [{ ...scarf, images: [] }] },
  ])('restores the editable brand cover for $name', async ({ products }) => {
    const sections = await homepageSections(products);
    expect(sections.map(section => section.type)).toEqual([
      BrandIntroduction, NewArrivals, ShippingMap, FeaturedCollections, CategoryTiles,
    ]);
    expect(sections[0].props.lead).toBe(true);
  });

  it('does not turn country or mode selection into a permanent playback pause', () => {
    const map = read('components/ShippingMap.tsx');
    expect(map).toContain('const [paused, setPaused] = useState(false)');
    expect(map).not.toContain('setPaused(true)');
    expect(map).toContain('setPaused(current => !current)');
    expect(map).toContain('svg?.pauseAnimations()');
    expect(map).toContain('svg?.unpauseAnimations()');
  });
  it('keeps optional playback and focus-safe destination selection', () => {
    const map = read('components/ShippingMap.tsx');
    expect(map).toContain('prefers-reduced-motion');
    expect(map).toContain('visibilitychange');
    expect(map).toContain('if (!running || selectFocused) return');
    expect(map).toContain('aria-pressed={paused}');
  });
  it('uses existing palette and control tokens, without a map SDK or a new font', () => {
    const css = read('components/ShippingMap.module.css');
    expect(css).toContain('background: var(--color-bg)');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).toContain('min-height: 44px');
    expect(css).toContain('var(--font-cormorant)');
    expect(read('components/ShippingMap.tsx')).toContain('/maps/shipping-world.svg');
  });
  it('keeps the product photograph free of decorative shimmer', () => {
    const css = read('components/ProductCard.module.css');
    expect(css).toContain('.sheen { display: none; }');
    expect(css).not.toContain('@keyframes sheenSweep');
    expect(css).not.toContain('@keyframes badgeShimmer');
  });
  it('keeps campaign shopping links and the fallback brand links large enough to tap', () => {
    const cover = read('app/(shop)/page.module.css');
    const introduction = read('components/BrandIntroduction.module.css');
    expect(cover).toMatch(/\.shopScarf,\s*\.shopAll[^{]*\{[^}]*min-height:\s*44px/);
    expect(introduction).toMatch(/\.shopLink,\s*\.standard\s*\{[^}]*min-height:\s*44px/);
    expect(read('components/ui/Button.module.css')).toContain('min-height: var(--ctrl-h-mobile)');
  });
});
