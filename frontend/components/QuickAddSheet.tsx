'use client';

import { useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useFocusTrap } from '@/lib/useFocusTrap';
import { useCart } from '@/context/CartContext';
import { useProductSelection } from './ProductSelectionContext';
import Button from '@/components/ui/Button';
import { OptionPill, OptionPillGroup } from '@/components/ui/OptionPill';
import { ColourSwatchGroup, type Swatch } from '@/components/ui/ColourSwatch';
import Price from './Price';
import { maxOrderable, stockBySize, type VariantLike } from '@/lib/variantStock';
import { usesBodyChart } from '@/lib/storefrontEdit';
import SizeChartDrawer from './SizeChartDrawer';
import styles from './QuickAddSheet.module.css';
import { localeFromPathname } from '@/lib/i18n';
import { getDictionary } from '@/lib/dictionaries';

type Props = {
  open: boolean;
  onClose: () => void;
  colours: string[];
  colourHexMap?: Record<string, string>;
  sizes: string[];
  productName: string;
  productId: string;
  price: number;
  stock?: number | null;
  /** Per-size stock rows — see lib/variantStock.ts. */
  sizeVariants?: VariantLike[] | null;
  image?: string;
};

// Mobile "quick add" bottom sheet opened from the sticky buy bar. Lets the
// shopper choose colour + size + quantity and add to bag without scrolling
// away. Shares ProductSelectionContext with the inline picker, so selections
// stay in sync.
export default function QuickAddSheet({
  open, onClose, colours, colourHexMap, sizes, productName, productId, price, stock, sizeVariants, image,
}: Props) {
  const locale = localeFromPathname(usePathname());
  const copy = getDictionary(locale);
  const panelRef = useRef<HTMLDivElement>(null);
  const sizePicker = useRef<HTMLDivElement>(null);
  // Declared before the `if (!open) return null` below — a hook cannot sit
  // after an early return.
  useFocusTrap(panelRef, open);
  const { selectedColour, setSelectedColour, selectedSize, setSelectedSize, qty, setQty } = useProductSelection();
  const { addToCart } = useCart();

  // Same ceiling as the desktop panel, from the same rule. This sheet held its
  // own copy of `Math.min(stock ?? 10, 10)`, so fixing the panel alone would
  // have left the mobile path — the one most people use — still offering ten of
  // a size with one in stock.
  const bySize = useMemo(() => stockBySize(sizeVariants), [sizeVariants]);
  const maxQty = maxOrderable(bySize, selectedSize, stock);

  useEffect(() => {
    if (maxQty > 0 && qty > maxQty) setQty(maxQty);
  }, [maxQty, qty, setQty]);
  const needsColour = colours.length > 0 && !selectedColour;
  const needsSize = sizes.length > 0 && !selectedSize;
  const hasTrackedSizes = Object.keys(bySize).length > 0;
  const canAdd = !needsColour && !needsSize && maxQty > 0;

  // Escape closes; lock background scroll while open.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;

  const swatches: Swatch[] = colours.map(name => ({ name, hex: colourHexMap?.[name.toLowerCase()] ?? null }));

  function handleAdd() {
    if (needsSize) {
      sizePicker.current?.querySelector<HTMLButtonElement>('button[aria-pressed]:not(:disabled)')?.focus();
      return;
    }
    if (!canAdd) return;
    addToCart({ productId, name: productName, price, colour: selectedColour, size: selectedSize, quantity: qty, stock: hasTrackedSizes && selectedSize ? maxQty : stock ?? undefined, image });
    onClose();
  }

  const ctaLabel = needsColour ? copy.product.selectColour : needsSize ? copy.product.selectSize : canAdd ? copy.product.add : copy.product.soldOut.toUpperCase();

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} className={styles.sheet} role="dialog" aria-modal="true" aria-label={`${copy.product.add}: ${productName}`}>
        <div className={styles.handle} aria-hidden="true" />

        <div className={styles.header}>
          <div className={styles.titleWrap}>
            <p className={styles.name}>{productName}</p>
            <p className={styles.price}><Price eur={Number(price)} /></p>
          </div>
          <button className={styles.close} onClick={onClose} aria-label={copy.common.close}>✕</button>
        </div>

        {colours.length > 0 && (
          <div className={styles.section}>
            <ColourSwatchGroup
              swatches={swatches}
              selectedName={selectedColour || undefined}
              onSelect={setSelectedColour}
              label={copy.product.colour}
              ariaLabel={copy.product.colour}
              soldOutLabel={copy.product.soldOut}
            />
          </div>
        )}

        {sizes.length > 1 && (
          <div className={styles.section} ref={sizePicker}>
            <div className={styles.rowLabel}>
              <span className={styles.label}>{copy.product.size}</span>
              {usesBodyChart(sizes) && <SizeChartDrawer className={styles.sizeGuide} label={copy.product.sizingChart} />}
            </div>
            <OptionPillGroup ariaLabel={copy.product.size}>
              {sizes.map(size => {
                const soldOut = hasTrackedSizes && (bySize[size.trim()] ?? 0) <= 0;
                return (
                  <OptionPill
                    key={size}
                    selected={!soldOut && selectedSize === size}
                    disabled={soldOut}
                    onSelect={() => setSelectedSize(selectedSize === size ? '' : size)}
                    ariaLabel={soldOut ? `${copy.product.size} ${size} — ${copy.product.soldOut}` : `${copy.product.size} ${size}`}
                  >
                    {size}
                  </OptionPill>
                );
              })}
            </OptionPillGroup>
          </div>
        )}

        <div className={styles.section}>
          <div className={styles.rowLabel}>
            <span className={styles.label}>{copy.product.quantity}</span>
            <div className={styles.stepper}>
              <button className={styles.stepBtn} onClick={() => setQty(q => Math.max(1, q - 1))} disabled={qty <= 1} aria-label={copy.product.decrease}>−</button>
              <span className={styles.qtyVal}>{qty}</span>
              <button className={styles.stepBtn} onClick={() => setQty(q => Math.min(maxQty, q + 1))} disabled={qty >= maxQty} aria-label={copy.product.increase}>+</button>
            </div>
          </div>
        </div>

        <div className={styles.cta}>
          <Button variant={canAdd ? 'primary' : !needsColour && needsSize ? 'prompt' : 'disabled'} onClick={handleAdd}>
            {ctaLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
