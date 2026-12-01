import type { Metadata } from 'next';
import styles from './page.module.css';
import Link from 'next/link';
import ReviewsCarousel, { MAX_REVIEWS, type ReviewData } from '@/components/ReviewsCarousel';
import { curateReviews } from '@/lib/reviewCuration';
import NewArrivals, { getNewArrivals } from '@/components/NewArrivals';
import BrandIntroduction from '@/components/BrandIntroduction';
import PrintStudy from '@/components/PrintStudy';
import CategoryTiles from '@/components/CategoryTiles';
import FeaturedCollections from '@/components/FeaturedCollections';
import Image from 'next/image';
import ShippingMap from '@/components/ShippingMap';
import { getContent } from '@/lib/content';
import { productPath, shopPath } from '@/lib/urls';
import { isValidImageUrl } from '@/lib/imageUtils';
import { getPageMeta } from '@/lib/pageSeo';
import { SITE } from '@/lib/i18n';

// Self-referencing canonical for the homepage (kept — without it GSC flagged
// "/" as duplicate). Title/description fall back to the layout defaults unless
// an editable page-SEO override is set in admin / by the Rebuild SEO pipeline.
export async function generateMetadata(): Promise<Metadata> {
  const o = await getPageMeta('/');
  return {
    alternates: { canonical: SITE },
    ...(o?.metaTitle ? { title: { absolute: o.metaTitle } } : {}),
    ...(o?.metaDescription ? { description: o.metaDescription } : {}),
  };
}

// Only what the marquee needs. Calling /api/reviews with NO params hits the
// route's unpaginated branch and returned EVERY approved review (~107) — which
// the carousel then doubles for the infinite scroll, so hundreds of review cards
// were serialised into the homepage HTML for a decorative strip. The true
// average/count still come from /summary below, so the social proof stays honest.
// How many the strip shows is the carousel's business — see MAX_REVIEWS there.
// Curation picks exactly that many out of the pool.
// Read a wider slice than we show, so curateReviews has something to choose
// between. Twelve of twelve is not a selection. Still far short of the ~107
// approved reviews the unpaginated branch would return, which is the payload
// problem this limit was introduced to fix.
const REVIEW_POOL = 40;

async function getReviews(): Promise<ReviewData[]> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/reviews?limit=${REVIEW_POOL}`, {
      next: { revalidate: 3600 },
    });
    if (!res.ok) return [];
    const data = await res.json();
    // The paginated branch returns { reviews, ... }; the legacy one an array.
    const all: ReviewData[] = Array.isArray(data) ? data : (data.reviews ?? []);
    // Most specific first, RATING-BLIND. The average and count shown beside the
    // carousel come from /summary over every approved review, so what leads the
    // strip cannot move the number a customer reads — which is what keeps this
    // curation and not selective presentation.
    return curateReviews(all, MAX_REVIEWS);
  } catch {
    return [];
  }
}

// Brand-wide average + count over EVERY approved review at any rating —
// independent of how many the carousel displays, so the headline figure stays
// accurate however the strip is curated.
//
// This comment used to say "all 4★+ reviews", describing a filter that was
// deliberately removed: computing the average from 4★+ only made it incapable
// of falling below 4.0 whatever customers actually said, while that same figure
// feeds aggregateRating in the product JSON-LD and is therefore asserted to
// Google as fact. /api/reviews/summary has been correct for a while; the
// comment was still advertising the bug, which is how someone "restores" it.
async function getReviewSummary(): Promise<{ average: number; count: number }> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/reviews/summary`, {
      next: { revalidate: 3600 },
    });
    if (!res.ok) return { average: 0, count: 0 };
    const d = await res.json();
    return { average: Number(d?.average) || 0, count: Number(d?.count) || 0 };
  } catch {
    return { average: 0, count: 0 };
  }
}

export default async function Home() {
  const [carouselReviews, summary, cms, arrivals] = await Promise.all([
    getReviews(),
    getReviewSummary(),
    getContent(),
    getNewArrivals(),
  ]);
  const content = cms ?? {};
  const withMessage = carouselReviews.filter(r => r.message.trim().length > 0);
  const avg = summary.average;

  // This is a story about one specific illustration. Removing the scarf from
  // New arrivals retires the campaign and restores the editable brand cover.
  const scarf = arrivals.find(p => p._id === '6a0876441888fda0392df21a');
  const photographs = scarf?.images?.filter(photo => isValidImageUrl(photo.url)) ?? [];
  const portrait = photographs.find(photo => photo.isPrimary);
  const print = photographs.find(photo => photo.slot === 'front' && photo.url !== portrait?.url);
  const hasCampaign = Boolean(scarf && portrait);

  return (
    <main>
      {scarf && portrait ? (
        <section className={styles.cover} aria-labelledby="cover-title">
          <div className={styles.coverCopy}>
            <p className={styles.material}>Hand-illustrated silk scarf</p>
            <h1 className={styles.coverTitle} id="cover-title">The Grand <em>Tour</em></h1>
            <p className={styles.description}>
              A pyramid seen from Sabreen’s rooftop in Egypt. The Acropolis in Athens.
              Swans in Ireland. Three places she drew onto one silk square.
            </p>
            <div className={styles.coverActions}>
              <Link href={productPath(scarf)} className={styles.shopScarf}
                data-track="card_click" data-track-product={scarf._id} data-track-name={scarf.name}>Shop the scarf</Link>
              <Link href={shopPath()} className={styles.shopAll}>Browse all pieces</Link>
            </div>
            <p className={styles.specs}>80 × 80 cm <span aria-hidden="true">/</span> Hand-rolled edges</p>
          </div>
          <div className={styles.spread} data-print={Boolean(print)}>
            <div className={styles.portrait}>
              <Image src={portrait.url} alt={portrait.alt || scarf.name} fill preload
                sizes={print ? '(max-width: 700px) 72vw, 40vw' : '(max-width: 700px) 100vw, 60vw'} />
            </div>
            {print && <PrintStudy src={print.url} alt={print.alt || 'The illustrated Grand Tour scarf'} />}
          </div>
        </section>
      ) : <BrandIntroduction content={content} lead />}

      <NewArrivals products={arrivals} />
      <ShippingMap />
      <FeaturedCollections />
      <CategoryTiles content={content} />
      {hasCampaign && <BrandIntroduction content={content} />}

      {withMessage.length > 0 && (
        <section className={styles.reviews}>
          <div className={styles.reviewsHeader}>
            <h2 className={styles.reviewsTitle}>What our customers say</h2>
            {summary.count > 0 && (
              <p className={styles.reviewsSummary}>
                <span className={styles.avgStar}>★</span>
                {avg.toFixed(1)} from {summary.count} reviews
              </p>
            )}
          </div>
          <ReviewsCarousel reviews={withMessage} />
          <div className={styles.reviewsFooter}>
            <Link href="/reviews" className={styles.reviewsLink}>Read all reviews</Link>
          </div>
        </section>
      )}
    </main>
  );
}
