// Google Merchant Center product feed (RSS 2.0 + g: namespace).
//
// Served at https://www.silkilinen.com/feed/google.xml. Submit this URL once
// in Merchant Center → Products → Feeds → "Scheduled fetch". Google then
// re-fetches on its own schedule. This route reuses the public /api/products
// catalogue and caches it for ten minutes.
//
// We emit one <item> per sellable variant (colour × size) sharing a
// g:item_group_id so Google treats them as variants of one product. Products
// without variants emit a single item. Colour/size come from the variants;
// gender/age_group come from the new product fields (default unisex/adult).

import { productPath } from '@/lib/urls';
import { feedTitle } from '@/lib/feedTitle';
import { apiList } from '@/lib/apiFetch';
import { brand } from '@/lib/brand';

const BASE = brand.url;
const API = process.env.NEXT_PUBLIC_API_URL;
const FETCH_TIMEOUT_MS = 8000;

type Variant = { _id?: string; colour?: string; size?: string; stockLevel?: number };
type Image = { url?: string; isPrimary?: boolean; associatedColour?: string };
type Product = {
  _id: string;
  slug?: string;
  name: string;
  description?: string;
  price?: number;
  compareAtPrice?: number;
  category?: string;
  inStock?: boolean;
  totalStock?: number;
  colours?: string[];
  sizes?: string[];
  colorName?: string;
  materialComposition?: string;
  /** Silk weight, served by the card projection this route already reads. */
  momme?: string;
  gender?: string;
  ageGroup?: string;
  variants?: Variant[];
  images?: Image[];
  image?: string;
};

function xml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cleanText(s: unknown, max: number): string {
  return String(s ?? '')
    .replace(/<[^>]*>/g, ' ') // strip any HTML
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function priceTag(n: number): string {
  return `${n.toFixed(2)} EUR`;
}

// Google requires `color` for apparel. Brand colour names appear in product
// titles ("Sunset copper silk robe", "Bare champagne silk nightshirt"), so when
// no colour field is set we derive one from the title rather than ship an item
// missing the required attribute (the "Missing color" disapproval). Longer
// phrases first so "sunset copper" wins over "copper".
const COLOUR_TERMS: [RegExp, string][] = [
  [/sunset copper/i, 'Sunset Copper'],
  [/sky blue/i, 'Sky Blue'],
  [/champagne/i, 'Champagne'],
  [/blush/i, 'Blush'],
  [/garnet/i, 'Garnet'],
  [/copper/i, 'Copper'],
  [/silver/i, 'Silver'],
  [/\bsage\b/i, 'Sage'],
  [/onyx|\bblack\b/i, 'Black'],
  [/ivory|\bcream\b/i, 'Ivory'],
  [/\bwhite\b/i, 'White'],
  [/\bblue\b/i, 'Blue'],
  [/\bpink\b/i, 'Pink'],
];
function deriveColourFromName(name?: string): string {
  if (!name) return '';
  for (const [re, label] of COLOUR_TERMS) {
    if (re.test(name)) return label;
  }
  return '';
}

// Prefer the image tagged with the variant's colour, else the primary image.
function imageForColour(p: Product, colour?: string): string {
  const imgs = p.images || [];
  if (colour) {
    const match = imgs.find(
      i => i.url && i.associatedColour && i.associatedColour.toLowerCase() === colour.toLowerCase(),
    );
    if (match?.url) return match.url;
  }
  const primary = imgs.find(i => i.isPrimary && i.url) || imgs.find(i => i.url);
  return primary?.url || p.image || '';
}

// Merchant rejected some additional_image_link entries as "Unsupported image
// type" — originals uploaded as HEIC/AVIF keep that format at the raw
// Cloudinary URL. Route every feed image through a Cloudinary transform that
// forces JPEG (universally accepted by Google) at a sane size. Non-Cloudinary
// URLs pass through unless their extension is one Google can't read.
const UNSUPPORTED_IMG = /\.(heic|heif|avif|svg|mp4|mov|webm)(\?|$)/i;
function feedImage(url: string): string {
  if (!url) return '';
  if (url.includes('res.cloudinary.com') && url.includes('/upload/')) {
    return url.replace('/upload/', '/upload/f_jpg,q_auto:good,w_1600,c_limit/');
  }
  return UNSUPPORTED_IMG.test(url) ? '' : url;
}

// Google's adult-content policy disapproves lingerie-adjacent items unless
// they're declared with g:adult. Declaring them serves the listings in the
// contexts Google allows instead of blocking them outright.
const ADULT_TERMS = /linger|bikini|brief|knicker|thong|bralette|\bbra\b|underwear|intimate/i;
function isAdultItem(p: Product): boolean {
  return ADULT_TERMS.test(p.category || '') || ADULT_TERMS.test(p.name || '');
}

async function getProducts(): Promise<Product[]> {
  if (!API) return [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`${API}/api/products?full=true`, {
      // The CDN caches the final XML. Read fresh catalogue data whenever the
      // feed regenerates so a stale upstream response cannot reset its TTL.
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function buildItem(
  p: Product,
  opts: {
    id: string;
    colour?: string;
    size?: string;
    availability: 'in_stock' | 'out_of_stock';
    imageLink: string;
    groupId?: string;
    variantId?: string;
    /** Human category name for g:product_type; falls back to the slug. */
    categoryLabel?: string;
  },
): string {
  const regular = Number(p.price) || 0;
  const compare = Number(p.compareAtPrice) || 0;
  // In this store `price` is the current price and `compareAtPrice` the
  // higher "was" price. Google wants price = regular, sale_price = discounted.
  const regularPrice = compare > regular ? compare : regular;
  const salePrice = compare > regular ? regular : null;

  const colour = opts.colour || p.colorName || p.colours?.[0] || deriveColourFromName(p.name);
  const size = opts.size || p.sizes?.[0];
  const link = `${BASE}${productPath(p)}${opts.variantId ? `?variant=${encodeURIComponent(opts.variantId)}` : ''}`;

  // Up to 10 extra images (Google's cap), skipping the main one and anything
  // in a format Merchant can't ingest.
  const mainImage = feedImage(opts.imageLink);
  const extras = (p.images || [])
    .map(i => feedImage(i.url || ''))
    .filter((u): u is string => Boolean(u) && u !== mainImage)
    .slice(0, 10);

  const lines = [
    `      <g:id>${xml(opts.id)}</g:id>`,
    opts.groupId ? `      <g:item_group_id>${xml(opts.groupId)}</g:item_group_id>` : '',
    // Not p.name directly: feedTitle appends the momme where one is
    // recorded, which is an attribute people search and which no other feed
    // field carries (g:material takes the fibre, not the weight).
    `      <g:title>${xml(cleanText(feedTitle(p.name, p.momme, p.materialComposition), 150))}</g:title>`,
    `      <g:description>${xml(cleanText(p.description || p.name, 4900))}</g:description>`,
    `      <g:link>${xml(link)}</g:link>`,
    mainImage ? `      <g:image_link>${xml(mainImage)}</g:image_link>` : '',
    ...extras.map(u => `      <g:additional_image_link>${xml(u)}</g:additional_image_link>`),
    `      <g:availability>${opts.availability}</g:availability>`,
    `      <g:price>${priceTag(regularPrice)}</g:price>`,
    salePrice !== null ? `      <g:sale_price>${priceTag(salePrice)}</g:sale_price>` : '',
    `      <g:brand>SILKILINEN</g:brand>`,
    `      <g:condition>new</g:condition>`,
    `      <g:identifier_exists>no</g:identifier_exists>`,
    isAdultItem(p) ? `      <g:adult>yes</g:adult>` : '',
    `      <g:gender>${xml(p.gender || 'unisex')}</g:gender>`,
    `      <g:age_group>${xml(p.ageGroup || 'adult')}</g:age_group>`,
    colour ? `      <g:color>${xml(colour)}</g:color>` : '',
    size ? `      <g:size>${xml(size)}</g:size>` : '',
    p.materialComposition ? `      <g:material>${xml(cleanText(p.materialComposition, 200))}</g:material>` : '',
    p.category
      ? `      <g:product_type>${xml(cleanText(opts.categoryLabel || String(p.category).replace(/-/g, ' '), 750))}</g:product_type>`
      : '',
  ].filter(Boolean);

  return `    <item>\n${lines.join('\n')}\n    </item>`;
}

function itemsForProduct(p: Product, labelBySlug: Record<string, string> = {}): string[] {
  if (!p?._id || !p.name || !(Number(p.price) > 0)) return [];

  const variants = (p.variants || []).filter(v => v.colour || v.size);
  if (variants.length > 0) {
    // The earliest variant keeps the ID the single-item feed already used.
    // Include the product ID in new IDs because colour siblings can share SKUs
    // and copied products can also share variant IDs.
    const legacyVariant = variants.filter(v => v._id)
      .sort((a, b) => String(a._id).localeCompare(String(b._id)))[0] || variants[0];
    const grouped = variants.length > 1;
    return variants.map((v, i) => buildItem(p, {
      id: v === legacyVariant ? p._id : `${p._id}-${v._id || i}`,
      colour: v.colour?.trim(),
      size: v.size?.trim(),
      availability: (Number(v.stockLevel) || 0) > 0 ? 'in_stock' : 'out_of_stock',
      imageLink: imageForColour(p, v.colour),
      groupId: grouped ? p._id : undefined,
      variantId: grouped ? v._id : undefined,
      categoryLabel: labelBySlug[String(p.category || '')] || '',
    }));
  }

  const inStock = p.inStock ?? (Number(p.totalStock) || 0) > 0;
  return [
    buildItem(p, {
      id: p._id,
      categoryLabel: labelBySlug[String(p.category || '')] || '',
      availability: inStock ? 'in_stock' : 'out_of_stock',
      imageLink: imageForColour(p),
    }),
  ];
}

export async function GET() {
  const products = await getProducts();

  // g:product_type carried the raw SLUG — Google was told these pieces belong
  // to "lounge" and "pillowcases" rather than "Loungewear" and "Sleep
  // Essential". product_type is our own taxonomy signal for Shopping, so
  // sending an internal identifier weakens the categorisation for nothing.
  // Same fix as the breadcrumb: ask for the label instead of guessing it.
  const cats = await apiList<{ slug: string; label: string }>(
    `${process.env.NEXT_PUBLIC_API_URL}/api/categories`,
    { next: { revalidate: 300 } },
  );
  const labelBySlug: Record<string, string> = Object.fromEntries(
    cats.filter(c => c.slug && c.label).map(c => [c.slug, c.label]),
  );

  const items = products.flatMap(p => itemsForProduct(p, labelBySlug));

  // An empty result almost always means the backend was unreachable (the
  // store always has products). Return 503 rather than a valid-but-empty
  // feed so Merchant Center keeps the last good fetch instead of
  // disapproving the whole catalogue.
  if (items.length === 0) {
    return new Response('Feed temporarily unavailable', { status: 503 });
  }

  const body =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n` +
    `  <channel>\n` +
    `    <title>SILKILINEN</title>\n` +
    `    <link>${BASE}</link>\n` +
    `    <description>Pure silk and linen intimates by SILKILINEN</description>\n` +
    `${items.join('\n')}\n` +
    `  </channel>\n` +
    `</rss>\n`;

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      // stale-while-revalidate was 86400 — a full DAY. A product feed whose
      // links can change must never be served that stale: after the catalogue
      // was renamed and re-slugged, Google could still have fetched a feed
      // carrying yesterday's URLs, every one of which now 301s. Merchant Center
      // treats a redirecting g:link as a problem, and the account saw active
      // items drop 24 -> 14 in that window.
      //
      // One hour keeps the CDN doing its job while bounding how wrong the feed
      // can be after a change. The 503-on-empty guard below is the other half:
      // never publish a feed we are not sure of.
      'Cache-Control': 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600',
    },
  });
}
