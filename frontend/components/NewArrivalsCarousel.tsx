'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import ProductCard, { type ProductCardData } from './ProductCard';
import styles from './NewArrivals.module.css';

export default function NewArrivalsCarousel({ products }: { products: ProductCardData[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number } | null>(null);
  const suppressClick = useRef(false);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    function updateControls() {
      if (!track) return;
      setCanPrev(track.scrollLeft > 2);
      setCanNext(track.scrollWidth - track.clientWidth - track.scrollLeft > 2);
    }

    updateControls();
    const observer = new ResizeObserver(updateControls);
    observer.observe(track);
    track.addEventListener('scroll', updateControls, { passive: true });
    return () => {
      observer.disconnect();
      track.removeEventListener('scroll', updateControls);
    };
  }, [products.length]);

  function scrollByPage(direction: 1 | -1) {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * track.clientWidth * 0.9 });
  }

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    const track = event.currentTarget;
    if (event.pointerType === 'touch' || event.button !== 0 || track.scrollWidth <= track.clientWidth) return;
    drag.current = { x: event.clientX, left: track.scrollLeft };
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    const distance = event.clientX - drag.current.x;
    if (!suppressClick.current && Math.abs(distance) < 5) return;
    suppressClick.current = true;
    const track = event.currentTarget;
    track.classList.add(styles.dragging);
    track.scrollLeft = drag.current.left - distance;
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    drag.current = null;
    event.currentTarget.classList.remove(styles.dragging);
  }

  return (
    <section className={styles.section} aria-labelledby="new-arrivals-heading" data-count={products.length}>
      <div className={styles.header}>
        <h2 id="new-arrivals-heading" className={styles.title}>New arrivals</h2>
        <div className={styles.actions}>
          <Link href="/shop?new=true" className={styles.viewAll} aria-label="View all new arrivals">View all</Link>
          {(canPrev || canNext) && (
            <div className={styles.controls}>
              <button type="button" aria-label="Previous new arrivals" aria-controls="new-arrivals-products"
                disabled={!canPrev} onClick={() => scrollByPage(-1)}>
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <button type="button" aria-label="Next new arrivals" aria-controls="new-arrivals-products"
                disabled={!canNext} onClick={() => scrollByPage(1)}>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>
      <div className={styles.track} ref={trackRef} id="new-arrivals-products"
        onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
        onPointerLeave={endDrag} onPointerCancel={endDrag}
        onDragStart={event => { if (drag.current) event.preventDefault(); }}
        onClickCapture={event => {
          if (suppressClick.current && event.detail > 0) {
            event.preventDefault();
            event.stopPropagation();
            suppressClick.current = false;
          }
        }}
      >
        {products.map(product => (
          <div className={styles.item} key={product._id}>
            <ProductCard product={product} />
          </div>
        ))}
      </div>
    </section>
  );
}
