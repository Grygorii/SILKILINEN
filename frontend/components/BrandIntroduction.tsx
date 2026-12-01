import Image from 'next/image';
import Link from 'next/link';
import { type Content, val } from '@/lib/content';
import { isValidImageUrl } from '@/lib/imageUtils';
import { EditableImage, EditableText } from './inline/InlineEdit';
import HeroVideo from './HeroVideo';
import styles from './BrandIntroduction.module.css';

function videoPosterFrame(url: string) {
  if (!url.includes('/video/upload/')) return '';
  return url
    .replace('/video/upload/', '/video/upload/so_auto,q_auto,w_1600,c_limit/')
    .replace(/\.(mp4|webm|mov|m4v)$/i, '.jpg');
}

export default function BrandIntroduction({ content, lead = false }: { content: Content; lead?: boolean }) {
  const title = val(content, 'homepage_hero_title', 'Silk, designed in Ireland.');
  const subtitle = val(content, 'homepage_hero_subtitle', 'Founded in Donegal. Shipped worldwide.');
  const cta = val(content, 'homepage_hero_cta', 'Explore the collection');
  const video = val(content, 'homepage_hero_video');
  const still = videoPosterFrame(video) || val(content, 'homepage_hero_image');
  const hasStill = isValidImageUrl(still) || (still.startsWith('/') && !still.startsWith('//'));
  const alt = video ? '' : content.homepage_hero_image?.altText || '';

  return (
    <section className={styles.section} data-lead={lead} data-media={Boolean(video || hasStill)}>
      <div className={styles.media}>
        <EditableImage contentKey="homepage_hero_image" section="homepage">
          {hasStill && (
            <Image
              src={still}
              alt={alt}
              fill
              sizes={lead ? '(max-width: 700px) 100vw, 55vw' : '(max-width: 700px) 100vw, 35vw'}
              loading={lead ? 'eager' : 'lazy'}
              fetchPriority={lead ? 'high' : undefined}
              className={styles.image}
            />
          )}
        </EditableImage>
        {video && <HeroVideo src={video} poster={hasStill ? still : undefined} className={styles.video} />}
      </div>
      <div className={styles.copy}>
        <EditableText as={lead ? 'h1' : 'h2'} className={styles.title} contentKey="homepage_hero_title" value={title} />
        <EditableText as="p" className={styles.subtitle} contentKey="homepage_hero_subtitle" value={subtitle} />
        <div className={styles.links}>
          <EditableText as="a" href="/shop" contentKey="homepage_hero_cta" className={styles.shopLink} value={cta} />
          <Link href="/silk-standard" className={styles.standard}>Our silk standard</Link>
        </div>
      </div>
    </section>
  );
}
