import ProductCard, { type ProductCardData } from './ProductCard';
import type { PageLocale } from '@/lib/i18n';
import styles from './CrossSell.module.css';

async function getRelated(id: string): Promise<ProductCardData[]> {
  try {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_API_URL}/api/products/related/${id}`,
      { next: { revalidate: 120 } }
    );
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

export default async function CrossSell({ productId, locale = 'en' }: { productId: string; locale?: PageLocale }) {
  const related = await getRelated(productId);
  if (related.length === 0) return null;

  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>You might also like</h2>
      <div className={styles.grid}>
        {related.map(p => (
          <ProductCard key={p._id} product={p} locale={locale} />
        ))}
      </div>
    </section>
  );
}
