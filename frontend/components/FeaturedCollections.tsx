import Image from 'next/image';
import Link from 'next/link';
import { isValidImageUrl } from '@/lib/imageUtils';
import { collectionPath } from '@/lib/urls';
import styles from './FeaturedCollections.module.css';

const API = process.env.NEXT_PUBLIC_API_URL;

type Collection = {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  heroImage?: { url: string; alt?: string } | null;
};

async function getFeaturedCollections(): Promise<Collection[]> {
  try {
    const res = await fetch(`${API}/api/collections/featured`, {
      next: { revalidate: 300 },
    });
    return res.ok ? await res.json() : [];
  } catch {
    return [];
  }
}

export default async function FeaturedCollections() {
  const collections = await getFeaturedCollections();
  if (!collections.length) return null;

  return (
    <section aria-label="Featured collections" className={styles.section}>
      <div className={styles.grid}>
        {collections.map((collection, index) => {
          const photo = collection.heroImage;
          const hasPhoto = photo && isValidImageUrl(photo.url);
          return (
            <article key={collection._id} className={styles.feature} data-illustrated={Boolean(hasPhoto)}>
              {hasPhoto && (
                <div className={styles.photo}>
                  <Image
                    src={photo.url}
                    alt={photo.alt === collection.name ? '' : photo.alt || ''}
                    fill
                    className={styles.image}
                    sizes={index === 0
                      ? '(max-width: 700px) 90vw, (min-width: 1920px) 1024px, 55vw'
                      : '(max-width: 700px) 90vw, (min-width: 1920px) 880px, 46vw'}
                  />
                </div>
              )}
              <div className={styles.text}>
                <h2 className={styles.name}>{collection.name}</h2>
                {collection.description && <p className={styles.description}>{collection.description}</p>}
                <Link href={collectionPath(collection)} className={styles.link} aria-label={`Shop ${collection.name}`}>
                  Shop the collection
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
