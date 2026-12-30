import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('Google Merchant product feed', () => {
  it('uses full catalogue data and links each size with its own availability and a stable ID', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example');
    const xs = { _id: 'aa', colour: 'Copper', size: 'XS', stockLevel: 2, sku: 'SHARED-XS' };
    const small = { _id: 'ab', colour: 'Copper', size: 'S', stockLevel: 0, sku: 'SHARED-S' };
    const listings = [
      { _id: 'first', name: 'Copper robe', slug: 'copper-robe', price: 168, description: 'Pure mulberry silk robe', variants: [small, xs] },
      { _id: 'second', name: 'Blue robe', slug: 'blue-robe', price: 168, variants: [xs, small] },
    ];
    const fetch = vi.fn(async (url: string) => Response.json(url.endsWith('/api/categories') ? [] : listings));
    vi.stubGlobal('fetch', fetch);
    const { GET } = await import('@/app/feed/google.xml/route');

    const res = await GET();
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(match => match[1]);
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledWith('https://api.example/api/products?full=true', expect.objectContaining({ cache: 'no-store' }));
    expect(items).toHaveLength(4);
    expect(items.find(item => item.includes('<g:id>first-ab</g:id>'))).toContain('<g:availability>out_of_stock</g:availability>');
    expect(items.find(item => item.includes('<g:id>first</g:id>'))).toContain('/product/copper-robe?variant=aa');
    expect(items.find(item => item.includes('<g:id>second-ab</g:id>'))).toContain('<g:item_group_id>second</g:item_group_id>');
    expect(xml).toContain('<g:description>Pure mulberry silk robe</g:description>');
  });
});

it('falls back from unsupported photos and counts distinct gallery images before limiting extras', async () => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example');
  const images = [{ isPrimary: true, url: 'https://example.org/a.heic' },
    ...Array.from({ length: 13 }, (_, i) => ({ url: `https://example.org/${Math.max(1, i)}.jpg` }))];
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('/api/categories')
    ? [] : [{ _id: 'robe', name: 'Robe', price: 99, images }]));
  const { GET } = await import('@/app/feed/google.xml/route');
  const xml = await (await GET()).text();
  expect(xml).toContain('<g:image_link>https://example.org/1.jpg</g:image_link>');
  expect(xml.match(/<g:additional_image_link>/g)).toHaveLength(10);
  expect(xml).toContain('/11.jpg');
  expect(xml).not.toContain('/12.jpg');
  expect(xml).not.toContain('heic');
});
