import Image from 'next/image';
import Link from 'next/link';
import { type Content, val } from '@/lib/content';
import { isValidImageUrl } from '@/lib/imageUtils';
import { categoryPath } from '@/lib/urls';
import styles from './CategoryTiles.module.css';

const API = process.env.NEXT_PUBLIC_API_URL;

type Category = {
  slug: string;
  label: string;
  count: number;
  heroImage?: { url?: string } | null;
  sampleImage?: { url?: string } | null;
};

async function getCategories(): Promise<Category[]> {
  try {
    const res = await fetch(`${API}/api/categories`, { next: { revalidate: 300 } });
    return res.ok ? await res.json() : [];
  } catch {
    return [];
  }
}

export default async function CategoryTiles({ content = {} }: { content?: Content }) {
  const categories = (await getCategories()).filter(category => category.count > 0);
  if (!categories.length) return null;

  return (
    <section className={styles.section} aria-labelledby="shop-by-category-heading">
      <header className={styles.header}>
        <h2 id="shop-by-category-heading" className={styles.heading}>Shop by category</h2>
        <Link href="/shop" className={styles.all}>Shop all</Link>
      </header>
      <ul className={styles.index}>
        {categories.map(category => {
          const label = val(content, `category_tile_${category.slug}_title`, category.label);
          const image = [
            val(content, `category_tile_${category.slug}_image`),
            category.heroImage?.url,
            category.sampleImage?.url,
          ].find(isValidImageUrl);
          return (
            <li key={category.slug}>
              <Link href={categoryPath(category.slug)} prefetch={false} className={styles.row}>
                {image && (
                  <span className={styles.thumbnail}>
                    <Image src={image} alt="" fill sizes="56px" className={styles.image} />
                  </span>
                )}
                <span className={styles.label}>{label}</span>
                <span className={styles.count}>{category.count} {category.count === 1 ? 'piece' : 'pieces'}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
