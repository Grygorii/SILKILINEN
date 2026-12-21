import type { Metadata } from 'next';
import styles from './page.module.css';
import { getSiteSettings } from '@/lib/settings';
import { SITE } from '@/lib/i18n';

export const metadata: Metadata = {
  title: 'FAQ',
  description: 'Answers to common questions about SILKILINEN silk and linen products — materials, sizing, care, shipping, and returns.',
  alternates: { canonical: `${SITE}/faq` },
};

type Faq = { q: string; a: string };

async function getFaqs(): Promise<Faq[]> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/faq`, { next: { revalidate: 300 } });
    if (!res.ok) return FALLBACK_FAQS;
    const data = await res.json();
    return Array.isArray(data.items) && data.items.length ? data.items : FALLBACK_FAQS;
  } catch {
    return FALLBACK_FAQS;
  }
}

// Resilience fallback if the API is unreachable; the editable source of truth is
// the DB (admin → FAQ), which seeds from the same defaults on the backend.
const FALLBACK_FAQS = [
  {
    q: 'What materials do you use?',
    a: 'Our collections feature mulberry silk and European linen. Check each product page for its fabric, silk weight and care details.',
  },
  {
    q: 'How do I find my size?',
    a: 'We offer XS–XXL in most styles. Our size guide (linked on each product page) includes bust, waist, and hip measurements. If you are between sizes, we recommend sizing up for a relaxed fit or sizing down for a closer silhouette. Feel free to contact us and we can advise based on your measurements.',
  },
  {
    q: 'How should I care for silk garments?',
    a: 'Hand wash in cold water with a gentle detergent, or dry-clean. Never wring — gently press out excess water and lay flat or hang to dry away from direct sunlight. Iron on the lowest setting while slightly damp, on the reverse side. Specific care instructions are included on each product label.',
  },
  {
    q: 'Do you ship worldwide?',
    a: 'Yes. We ship from Donegal, Ireland to most countries. Standard international shipping typically takes 7–14 business days. Expedited options are available at checkout. Customs duties and import taxes for international orders are the responsibility of the recipient.',
  },
  {
    q: 'What is your return policy?',
    a: 'We accept returns within 14 days of delivery for unworn, unwashed items in original condition. To start a return, contact us at hello@silkilinen.com with your order number. Sale items and personalised pieces are non-refundable. Return shipping costs are the customer\'s responsibility unless the item is faulty.',
  },
  {
    q: 'Can I exchange an item for a different size?',
    a: 'We don’t offer direct exchanges at this time. Return the item within 14 days of delivery for a full refund, then place a new order for the size or colour you’d like — contact us first and we’ll help reserve your preferred piece where we can.',
  },
  {
    q: 'How long does it take to process my order?',
    a: 'Orders normally dispatch within 1–2 business days of payment. Current dispatch announcements take precedence. You will receive a shipping confirmation with tracking as soon as your order leaves us.',
  },
  {
    q: 'Do you offer gift wrapping?',
    a: 'All orders are packaged in our signature tissue-wrapped box with a ribbon — suitable for gifting. If you would like a personal note included, add a message in the order notes at checkout.',
  },
  {
    q: 'Where can I find sourcing details?',
    a: 'For sourcing or certification details about a specific piece, email hello@silkilinen.com with the product name.',
  },
  {
    q: 'Do you have an Etsy shop?',
    a: 'We do — our Etsy shop is where we first built our customer community. Reviews are labelled by source; some are from Etsy and others are submitted directly on this site. You can now also order directly here for the same quality with faster fulfilment.',
  },
  {
    q: 'I have a question not listed here. How can I contact you?',
    a: 'Reach us at hello@silkilinen.com or via the chat button in the bottom-right corner of this page. We aim to respond within one business day.',
  },
];

// Stored FAQs may still contain the previous seeded wording. Only revise the
// known legacy sentences, leaving custom admin answers intact.
function currentAnswer(answer: string) {
  return answer
    .replace('All orders are carefully prepared and dispatched within 1–2 business days of payment. During busy periods (sale events, gifting seasons) this may take a little longer.', 'Orders normally dispatch within 1–2 business days of payment. Current dispatch announcements take precedence.')
    .replace('All reviews shown on this site are from verified Etsy purchases.', 'Reviews are labelled by source; some are from Etsy and others are submitted directly on this site.');
}

export default async function FaqPage() {
  const [faqs, { supportEmail }] = await Promise.all([getFaqs(), getSiteSettings()]);
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <p className={styles.eyebrow}>Support</p>
        <h1 className={styles.title}>Frequently asked questions</h1>
        <div className={styles.list}>
          {faqs.map(({ q, a }) => (
            <details key={q} className={styles.item}>
              <summary className={styles.question}>{q}</summary>
              <p className={styles.answer}>{currentAnswer(a)}</p>
            </details>
          ))}
        </div>
        <div className={styles.cta}>
          <p>Still have questions?</p>
          <a href={`mailto:${supportEmail}`} className={styles.ctaLink}>Email us</a>
        </div>
      </div>
    </main>
  );
}
