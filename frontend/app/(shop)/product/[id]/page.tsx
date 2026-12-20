import type { Metadata } from 'next';
import { categoryLabel } from '@/lib/categoryLabel';
import { apiJson } from '@/lib/apiFetch';
import { permanentRedirect, notFound } from 'next/navigation';
import styles from './page.module.css';
import ProductOptions from '@/components/ProductOptions';
import StickyBuyBar from '@/components/StickyBuyBar';
import ProductGallery from '@/components/ProductGallery';
import { safeJsonLd } from '@/lib/safeJsonLd';
import PageTracker from '@/components/PageTracker';
import CrossSell from '@/components/CrossSell';
import ShopTheLook from '@/components/ShopTheLook';
import RecentlyViewed from '@/components/RecentlyViewed';
import ProductReviews from '@/components/ProductReviews';
import Price from '@/components/Price';
import ProductViewTracker from '@/components/ProductViewTracker';
import Breadcrumbs from '@/components/Breadcrumbs';
import { ProductSelectionProvider } from '@/components/ProductSelectionContext';
import { AccordionGroup, AccordionItem } from '@/components/ui/Accordion';
import ProductDelivery from '@/components/ProductDelivery';
import HolidayDispatchNotice from '@/components/HolidayDispatchNotice';
import FabricCare from '@/components/FabricCare';
import QualityMarks from '@/components/QualityMarks';
import { mommeReading, hasFabricDetail } from '@/lib/fabricCare';
import { getShippingPolicy, shippingDetailsFor, merchantReturnPolicy } from '@/lib/shippingSchema';
import { clampMeta } from '@/lib/clampMeta';
import { getLocale, apiLocaleQuery, hreflangAlternates, localeUrl, localeHref, type PageLocale } from '@/lib/i18n-server';
import { productHref, productPath } from '@/lib/urls';
import { brand } from '@/lib/brand';
import { getDictionary } from '@/lib/dictionaries';
import { basketCopy } from '@/lib/basketCopy';

const API = process.env.NEXT_PUBLIC_API_URL;

const champagneBriefsCopy = {
  en: { included: 'Includes one pair of briefs.', delivery: 'Delivery to Ireland', rates: 'All delivery rates' },
  de: { included: 'Enthält einen Slip.', delivery: 'Lieferung nach Irland', rates: 'Alle Versandkosten' },
  fr: { included: 'Comprend une culotte.', delivery: 'Livraison en Irlande', rates: 'Tous les tarifs de livraison' },
  it: { included: 'Include uno slip.', delivery: 'Consegna in Irlanda', rates: 'Tutti i costi di consegna' },
  es: { included: 'Incluye una braguita.', delivery: 'Envío a Irlanda', rates: 'Todas las tarifas de envío' },
};

async function getProduct(id: string, locale: PageLocale = 'en') {
  const q = apiLocaleQuery(locale);
  // Timed out: this runs during render, so an unresponsive API would hold the
  // route open rather than letting notFound() take over cleanly.
  // Untyped like the original: this page reads a wide, evolving set of product
  // fields, and narrowing it here would only move the guesswork into a type
  // that has to be kept in step by hand.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await apiJson<any>(`${API}/api/products/${id}${q ? `?${q}` : ''}`, { next: { revalidate: 120 } });
  return data && !data.error ? data : null;
}

type ProductReviewSummary = { average: number; count: number };
type ProductReview = { _id: string; reviewer: string; title?: string; message?: string; starRating: number; dateReviewed: string };

async function getProductReviews(productId: string): Promise<{ summary: ProductReviewSummary; recent: ProductReview[] } | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const [summaryRes, listRes] = await Promise.all([
      fetch(`${API}/api/reviews/summary?productId=${productId}`, { signal: ctrl.signal, next: { revalidate: 600 } }),
      fetch(`${API}/api/reviews?productId=${productId}&limit=6`, { signal: ctrl.signal, next: { revalidate: 600 } }),
    ]);
    clearTimeout(t);
    if (!summaryRes.ok) return null;
    const summary = await summaryRes.json();
    const listData = listRes.ok ? await listRes.json() : { reviews: [] };
    const recent = Array.isArray(listData) ? listData : (listData.reviews || []);
    if (!summary || typeof summary.count !== 'number' || summary.count === 0) return null;
    return { summary, recent };
  } catch {
    return null;
  }
}

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> }
): Promise<Metadata> {
  const { id } = await params;
  const locale = await getLocale();
  const product = await getProduct(id, locale);
  // Never let a missing product be indexed, even for the brief window before
  // notFound() renders.
  if (!product) return { title: 'Product not found', robots: { index: false, follow: true } };

  // Title template in app/layout.tsx appends " | Silkilinen", so the
  // per-page title shouldn't include the brand. metaTitle from the admin
  // editor is honoured as an absolute override when set.
  // A well-written metaTitle is self-contained (≤70 chars), so use it as an
  // ABSOLUTE title — appending the layout's " | Silkilinen" suffix to it pushed
  // long titles past 60 chars (the "title too long" audit warning). The bare
  // name still gets the template suffix.
  const titleStr = product.metaTitle || product.name;
  const title = product.metaTitle ? { absolute: product.metaTitle } : product.name;
  const description = clampMeta(product.metaDescription
    || (product.description ? product.description : `Shop ${product.name} at Silkilinen. Pure silk and linen intimates, shipped worldwide from Donegal.`));
  const canonicalPath = productPath({ slug: product.slug, _id: id });
  const url = localeUrl(locale, canonicalPath);
  const primaryImage = product.images?.find((i: { isPrimary: boolean }) => i.isPrimary);
  const image = primaryImage?.url || product.images?.[0]?.url || product.image || `${brand.url}/og-default.jpg`;

  return {
    title,
    description,
    openGraph: {
      title: titleStr,
      description,
      url,
      images: [{ url: image, width: 1200, height: 630, alt: product.altText || product.name }],
      siteName: 'Silkilinen',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title: titleStr,
      description,
      images: [image],
    },
    alternates: { canonical: url, languages: hreflangAlternates(canonicalPath) },
  };
}

// The description is stored with blank-line paragraph breaks (the admin editor
// is a textarea), but JSX collapses newlines — so multi-paragraph copy rendered
// as one run-on block. That, not a missing animation, is why the story read as a
// wall of text. Render the founder's own pacing instead of inventing new pacing.
function toParagraphs(text?: string): string[] {
  return String(text || '')
    .split(/\n\s*\n/)
    .map(p => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
}

function getStorySnippet(description?: string): { text: string; truncated: boolean } | null {
  if (!description?.trim()) return null;
  const d = description.trim();
  if (d.length < 20) return null;
  if (d.length <= 180) return { text: d, truncated: false };
  // Try to break at a sentence boundary
  const cutoff = d.lastIndexOf('. ', 180);
  if (cutoff > 60) return { text: d.slice(0, cutoff + 1), truncated: true };
  return { text: d.slice(0, 180) + '…', truncated: true };
}

export default async function ProductPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ variant?: string | string[] }>;
}) {
  const [{ id }, { variant }] = await Promise.all([params, searchParams]);
  const locale = await getLocale();
  const copy = getDictionary(locale);
  const product = await getProduct(id, locale);
  // Canonicalise to the slug URL: if reached via the ObjectId or an old slug,
  // 308-redirect to the current slug so there's exactly one indexable URL
  // (keeping the locale prefix so /de/product/<id> → /de/product/<slug>).
  if (product && product.slug && id !== product.slug) {
    permanentRedirect(productHref({ slug: product.slug }, locale));
  }
  // Reviews specifically for this product; null when no approved reviews
  // exist yet (skip the aggregateRating/review JSON-LD fields when null
  // — Google rejects schemas with zero-count or missing values).

  // A real 404, not a page that says "not found" with a 200.
  //
  // Rendering this inline was a SOFT 404: Google receives a successful
  // response, indexes it as a legitimate page, and the shop accumulates
  // indexed URLs whose only content is an apology. notFound() returns a true
  // 404 and renders app/not-found.tsx, which is already branded and offers a
  // way back into the collection.
  if (!product) notFound();

  const [productReviews, shippingPolicy] = await Promise.all([
    getProductReviews(product._id),
    getShippingPolicy(),
  ]);
  const shippingDetails = shippingDetailsFor(Number(product.price) || 0, shippingPolicy);
  const buyingNotes = product.slug === 'silk-bikini-briefs-in-bare-champagne' ? champagneBriefsCopy[locale] : null;
  const irelandMethods = buyingNotes ? shippingPolicy?.destinations.find(row => row.country === 'IE')?.methods ?? [] : [];

  const total = product.totalStock ?? product.stockLevel ?? null;
  const outOfStock = total === 0;
  const selectedVariant = typeof variant === 'string'
    ? product.variants?.find((row: { _id?: string }) => row._id === variant)
    : undefined;
  const selectedVariantOutOfStock = selectedVariant && (Number(selectedVariant.stockLevel) || 0) <= 0;
  // Asked before the row is drawn, by the same rule the panel uses to decide
  // whether to render: an accordion labelled "Fabric & care" that opens onto
  // nothing is worse than no row at all.
  const hasFabric = hasFabricDetail(product);
  const weight = mommeReading(product.momme, product.materialComposition);
  const fabricMeta = weight ? `${weight.value} momme` : undefined;
  // Design-system v1: manual isNewArrival flag set in admin. Fall back to
  // the 30-day-since-createdAt heuristic for products that pre-date the
  // field so the badge doesn't suddenly disappear from existing recent
  // products. Accept the legacy `isNew` value too for products migrated
  // from the original bad-field-name shipping.
  // Same rule as ProductCard: the manual flag, and nothing else.
  //
  // This used to fall back to "created within 30 days" via Date.now(), which
  // was wrong twice over. It disagreed with the card — a product with no flag
  // showed NEW on its own page and not in the grid it sits in — and it made the
  // render impure: the page is cached with revalidate 120, so the badge froze
  // at whatever Date.now() said when the snapshot was taken and then lied for
  // as long as the cache held.
  const showNew = Boolean(product.isNewArrival ?? product.isNew);

  const allImages = product.images?.length > 0
    ? product.images
    : product.image
      ? [{ url: product.image, alt: product.name }]
      : [];

  type GalleryImage = { url: string; alt?: string; isPrimary?: boolean; associatedColour?: string; order?: number };
  const variantImage = selectedVariant?.colour && allImages.find((img: GalleryImage) =>
    img.associatedColour?.toLowerCase() === String(selectedVariant.colour).toLowerCase());
  const galleryImages: GalleryImage[] = variantImage
    ? [variantImage, ...allImages.filter((img: GalleryImage) => img !== variantImage)]
        .map((img: GalleryImage) => ({ ...img, isPrimary: img === variantImage }))
    : allImages;
  const snippet = getStorySnippet(product.description);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description || '',
    // Google recommends multiple images for Product rich results — emit the
    // whole gallery, not just the first shot.
    image: galleryImages.length ? galleryImages.map((g: { url?: string }) => g.url).filter(Boolean) : undefined,
    brand: { '@type': 'Brand', name: 'SILKILINEN' },
    // Apparel attributes — also published authoritatively in /feed/google.xml,
    // but emitting the valid schema.org props here helps free listings and
    // rich results. Each is omitted when the product lacks the data.
    color: selectedVariant?.colour || product.colorName || product.colours?.[0],
    size: selectedVariant?.size || (product.sizes?.length ? product.sizes : undefined),
    ...(product.materialComposition ? { material: product.materialComposition } : {}),
    offers: {
      '@type': 'Offer',
      priceCurrency: 'EUR',
      price: Number(product.price).toFixed(2),
      availability: outOfStock || selectedVariantOutOfStock
        ? 'https://schema.org/OutOfStock'
        : 'https://schema.org/InStock',
      url: localeUrl(locale, productPath({ slug: product.slug, _id: id }) + (selectedVariant ? `?variant=${encodeURIComponent(selectedVariant._id)}` : '')),
      // GSC merchant-listing audit flagged these two as missing. Both are
      // policy-level (not per-product) so we always emit them.
      shippingDetails: shippingDetails,
      hasMerchantReturnPolicy: merchantReturnPolicy(shippingPolicy),
    },
    // Per-product aggregateRating + review — emitted only when there are
    // approved reviews linked to this productId. When count===0 the
    // fields are omitted (Google rejects empty/zero schemas) and the
    // GSC "missing aggregateRating" warning persists until the first
    // real review lands. Brand-level rating is still on Organization
    // in layout.tsx for the rest of the storefront.
    ...(productReviews
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: productReviews.summary.average,
            reviewCount: productReviews.summary.count,
            bestRating: 5,
            worstRating: 1,
          },
          review: productReviews.recent.slice(0, 5).map(r => ({
            '@type': 'Review',
            reviewRating: { '@type': 'Rating', ratingValue: r.starRating, bestRating: 5, worstRating: 1 },
            author: { '@type': 'Person', name: r.reviewer },
            datePublished: r.dateReviewed,
            reviewBody: r.message || r.title || '',
          })),
        }
      : {}),
  };

  // Breadcrumb JSON-LD — surfaces a structured trail in Google results
  // (Home > Shop > Category > Product) instead of the raw URL.
  // Fetched ONCE, above both the structured data and the visible trail.
  //
  // Ask for the label rather than prettifying the slug: `lounge` is the
  // category "Loungewear", and the breadcrumb said "Lounge" to every customer.
  // Resolved here rather than beside the visible crumbs because Google requires
  // BreadcrumbList to MATCH what is on the page — fixing one and not the other
  // would trade a wrong name for a structured-data mismatch, which is worse.
  const categoryLabelText = await categoryLabel(product.category);

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: copy.product.home, item: localeUrl(locale, '/') },
      { '@type': 'ListItem', position: 2, name: copy.nav.shop, item: localeUrl(locale, '/shop') },
      ...(product.category
        ? [{ '@type': 'ListItem', position: 3, name: categoryLabelText as string, item: localeUrl(locale, `/shop?category=${product.category}`) }]
        : []),
      { '@type': 'ListItem', position: product.category ? 4 : 3, name: product.name, item: localeUrl(locale, productPath({ slug: product.slug, _id: id })) },
    ],
  };

  // Visible trail mirroring the JSON-LD above (Home / Shop / Category / Product).
  const crumbs = [
    { label: copy.product.home, href: localeHref(locale, '/') },
    { label: copy.nav.shop, href: localeHref(locale, '/shop') },
    ...(product.category ? [{ label: categoryLabelText as string, href: localeHref(locale, `/shop?category=${product.category}`) }] : []),
    { label: product.name },
  ];

  return (
    <>
      <main className={styles.page}>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbJsonLd) }}
        />
        <ProductViewTracker id={product._id} name={product.name} price={product.price} image={galleryImages[0]?.url} category={product.category} />
        <PageTracker page="product" productId={product._id} />

        <Breadcrumbs items={crumbs} />


        <ProductSelectionProvider
          key={selectedVariant?._id}
          defaultColour={selectedVariant?.colour || product.colours?.[0] || ''}
          defaultSize={selectedVariant?.size || (product.sizes?.length === 1 ? product.sizes[0] : '')}
        >
          <div className={styles.inner}>
            {/* Gallery */}
            <div className={styles.galleryCol}>
              <ProductGallery
                images={galleryImages}
                name={product.name}
                productId={product._id}
                video={product.productVideo ?? null}
              />
            </div>

            {/* Info — sticky on desktop, static on mobile */}
            <div className={styles.infoCol}>
              {/* Design-system v1: NEW badge is a warm-beige uppercase pill,
                  sits as a label rather than an afterthought. The previous
                  "← Back to shop" link was removed — browser back is enough,
                  the link added noise above the title. */}
              {showNew && <span className={styles.newTag}>NEW</span>}
              <h1 className={styles.productName}>{product.name}</h1>

              {/* §22 puts the rating directly under the name, and it was the
                  one line of the order that had no implementation at all. The
                  figures were already being fetched — they feed aggregateRating
                  in the JSON-LD below — so this page has been telling Google
                  "4.9 from 23 reviews" while showing the customer nothing.

                  Same source as the structured data (/api/reviews/summary,
                  scoped by product), so the two cannot disagree. Silent when a
                  piece has no reviews rather than printing an empty five stars,
                  which reads as a rating of zero. */}
              {productReviews && (
                <a href="#product-reviews" className={styles.ratingLine}>
                  <span className={styles.ratingStars} aria-hidden="true">
                    {'★'.repeat(Math.round(productReviews.summary.average))}
                    {'☆'.repeat(5 - Math.round(productReviews.summary.average))}
                  </span>
                  <span className={styles.ratingValue}>{productReviews.summary.average.toFixed(1)}</span>
                  <span className={styles.ratingSep} aria-hidden="true">·</span>
                  <span className={styles.ratingCount}>
                    {productReviews.summary.count} {productReviews.summary.count === 1 ? copy.product.review : copy.product.reviews}
                  </span>
                </a>
              )}

              <QualityMarks composition={product.materialComposition} momme={product.momme} locale={locale} />

              <p className={styles.price}>
                <Price eur={Number(product.price)} className={product.compareAtPrice && product.compareAtPrice > product.price ? styles.priceSale : ''} />
                {product.compareAtPrice && product.compareAtPrice > product.price && (
                  <Price eur={Number(product.compareAtPrice)} className={styles.priceCompare} />
                )}
              </p>

              <ProductOptions
                fitNote={product.fitNote}
                sizeVariants={product.variants}
                colours={product.colours ?? []}
                // Colour lives in ONE place on this page now — see the block in
                // ProductOptions. It used to be stated here as well, under its
                // own COLOUR heading, above the price.
                colorName={product.colorName}
                colorVariants={product.colorVariants}
                locale={locale}
                colourHexMap={
                  // Build a name→hex map from the product's own colorName/Hex
                  // (single-colour case) plus any sibling colorVariants that
                  // happen to carry a hex. Missing colours fall through to
                  // the warm-beige placeholder in the swatch component.
                  (() => {
                    const map: Record<string, string> = {};
                    if (product.colorName && product.colorHex) {
                      map[String(product.colorName).toLowerCase()] = product.colorHex;
                    }
                    return map;
                  })()
                }
                sizes={product.sizes ?? []}
                productName={product.name}
                productId={product._id}
                price={product.price}
                outOfStock={outOfStock}
                stock={total ?? undefined}
                image={galleryImages[0]?.url}
              >
                {buyingNotes && (
                  <div className={styles.buyingNotes}>
                    <p>{buyingNotes.included}</p>
                    <div className={styles.deliveryHeader}>
                      {irelandMethods.length > 0 && (
                        <p className={styles.deliveryHeading}>{buyingNotes.delivery}</p>
                      )}
                      <a href={localeHref(locale, '/shipping')}>{buyingNotes.rates}</a>
                    </div>
                    {irelandMethods.length > 0 && (
                      <ul className={styles.deliveryMethods}>
                        {irelandMethods.map(method => {
                          const free = method.cost === 0 || (method.freeThreshold !== null && Number(product.price) >= method.freeThreshold);
                          const estimate = method.deliveryMin === method.deliveryMax
                            ? method.deliveryMin
                            : `${method.deliveryMin}–${method.deliveryMax}`;
                          return (
                            <li key={method.id}>
                              {method.label} · {free ? basketCopy[locale].free : <Price eur={method.cost} />}
                              {' · '}{estimate} {estimate === 1 ? basketCopy[locale].day : basketCopy[locale].days}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </ProductOptions>

              <HolidayDispatchNotice locale={locale} />

              {/* Story sentence — below Add to Bag so CTA is always above fold */}
              {snippet && (
                <p className={styles.storySentence}>
                  {snippet.text}
                  {snippet.truncated && (
                    <>{' '}<a href="#product-details" className={styles.readMore}>{copy.product.readMore}</a></>
                  )}
                </p>
              )}

              {/* Accordions — design-system v1. Only Product Details open by
                  default; the others reveal on click. 320ms ease. */}
              <div id="product-details" className={styles.accordions}>
                <AccordionGroup>
                  {product.description && (
                    <AccordionItem label={copy.product.details} defaultOpen>
                      {toParagraphs(product.description).map((para, i) => (
                        <p key={i} className={styles.descPara}>{para}</p>
                      ))}
                    </AccordionItem>
                  )}
                  {hasFabric && (
                    // The momme rides on the closed row: it is the number a
                    // premium silk buyer looks for, and it used to be two
                    // clicks and a paragraph away.
                    <AccordionItem label={copy.product.fabricCare} meta={fabricMeta}>
                      <FabricCare
                        composition={product.materialComposition}
                        momme={product.momme}
                        care={product.careInstructions}
                      />
                    </AccordionItem>
                  )}
                  <AccordionItem label={copy.product.deliveryReturns}>
                    <ProductDelivery locale={locale} />
                  </AccordionItem>
                  <AccordionItem label={copy.product.giftPackaging}>
                    Every order is wrapped in our signature tissue-lined box with ribbon — ready for gifting. Add a personal note in the order notes at checkout.
                  </AccordionItem>
                </AccordionGroup>
              </div>
            </div>
          </div>

          {/* Mobile sticky add-to-bag — same component the preview page uses,
              now on the live PDP so the buy action is always reachable on a
              phone. Hidden on desktop via its own CSS. */}
          <StickyBuyBar
            productId={product._id}
            productName={product.name}
            price={product.price}
            outOfStock={outOfStock}
            stock={total ?? undefined}
            image={galleryImages[0]?.url}
            colours={product.colours ?? []}
            sizes={product.sizes ?? []}
            sizeVariants={product.variants}
          />
        </ProductSelectionProvider>
      </main>

      {/* The rating line under the product name links here. */}
      <div id="product-reviews">
        <ProductReviews productId={product._id} productName={product.name} />
      </div>

      {/* The look comes BEFORE "you might also like": one is a second piece to
          add, the other is a set of alternatives to choose between. Showing
          alternatives first invites the customer off this page before they have
          been offered the pair. */}
      <ShopTheLook product={product} />

      <CrossSell productId={id} />
      <RecentlyViewed excludeId={id} />
    </>
  );
}
