import type { Metadata } from 'next';
import { getContent, val } from '@/lib/content';
import styles from './page.module.css';
import { getPageMeta } from '@/lib/pageSeo';
import { SITE } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const o = await getPageMeta('/about');
  return {
    alternates: { canonical: `${SITE}/about` },
    title: o?.metaTitle ? { absolute: o.metaTitle } : 'About Us',
    description: o?.metaDescription || 'The story behind SILKILINEN — pure silk and linen intimates made for everyday luxury, shipped worldwide from Donegal, Ireland.',
  };
}

export default async function AboutPage() {
  const content = (await getContent('about')) ?? {};

  const heroImage = val(content, 'about_hero_image');
  const image1 = val(content, 'about_story_image_1');
  const image2 = val(content, 'about_story_image_2');
  const rawText = val(content, 'about_story_text',
    'SILKILINEN began with a simple belief: that the garments closest to your skin should be made from the finest natural fibres.\n\nWe source Mulberry silk and European linen — chosen for their breathability, longevity, and the quiet luxury they bring to everyday moments.\n\nWe\'re an Irish brand based in Donegal, and we share a commitment to slow, considered work. We keep our collections small and considered, never rushing the process, so that what reaches you is exactly what we intended — something you\'ll reach for again and again.'
  );
  const paragraphs = rawText.split('\n\n').filter(Boolean);

  return (
    <main className={styles.page}>
      <div
        className={`${styles.hero} ${heroImage ? styles.heroWithImage : ''}`}
        style={heroImage ? { backgroundImage: `url(${heroImage})` } : undefined}
      >
        <p className={styles.heroEyebrow}>Our story</p>
        <h1>Born in Donegal,<br />worn everywhere.</h1>
      </div>

      <div className={styles.content}>
        {image1 && (
          <div className={styles.storyImageWrap}>
            <img src={image1} alt={content.about_story_image_1?.altText || 'Our story'} className={styles.storyImg} />
          </div>
        )}

        <div className={styles.textBlock}>
          <h2>Meet Sabreena</h2>
          <p className={styles.body}>In Donegal, Sabreena designs the collection down to the smallest details. Look closely at the sky blue nightshirt and you’ll see a fine line of white piping travel from the lapel to the cuffs, with a matching edge on the pocket.</p>
          {paragraphs.map((p, i) => (
            <p key={i} className={styles.body}>{p}</p>
          ))}
        </div>

        {image2 && (
          <div className={styles.storyImageWrap}>
            <img src={image2} alt={content.about_story_image_2?.altText || 'Our craft'} className={styles.storyImg} />
          </div>
        )}

        <div className={styles.valuesGrid}>
          {[
            { title: 'Natural fabrics', body: 'Our collections feature mulberry silk and European linen. Each product page lists its fabric and care details.' },
            { title: 'Small collections', body: 'We keep each collection small and considered, so nothing is wasted and every piece earns its place.' },
            { title: 'Silk weight', body: 'We list the momme weight of our silk so you can compare the fabrics across the collection.' },
            // "Designed in Ireland" is the specific, verified version of what this
            // card used to say vaguely. Sabreena designs the pieces in Donegal, and
            // that stays true of a piece manufactured abroad — which is exactly why
            // it is the claim worth making instead of one about a factory.
            { title: 'Designed in Ireland', body: 'Every piece is drawn and specified in Donegal by Sabreena — an Irish-founded brand, shipping worldwide.' },
          ].map(v => (
            <div key={v.title} className={styles.valueCard}>
              <h3 className={styles.valueTitle}>{v.title}</h3>
              <p className={styles.valueBody}>{v.body}</p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
