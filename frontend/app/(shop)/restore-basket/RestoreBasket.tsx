'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Button from '@/components/ui/Button';
import { useCart, type BasketDeliveryPreference, type CartItem } from '@/context/CartContext';
import { ApiError } from '@/lib/api';
import { getSavedBasket } from '@/lib/basketApi';
import { basketCopy } from '@/lib/basketCopy';
import { getDictionary } from '@/lib/dictionaries';
import { localeFromPathname, localeHref } from '@/lib/i18n';
import styles from './page.module.css';

type Snapshot = { items: CartItem[]; delivery: BasketDeliveryPreference };
type Result = { basket: Snapshot } | { error: 'expired' | 'loadFailed' };

export default function RestoreBasket() {
  const locale = localeFromPathname(usePathname());
  const labels = basketCopy[locale];
  const cartCopy = getDictionary(locale).cart;
  const { cart, hydrated, restoreCart } = useCart();
  const [result, setResult] = useState<Result>();
  const [attempt, setAttempt] = useState(0);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    const token = window.location.hash.slice(1);
    const controller = new AbortController();
    const signal = AbortSignal.any?.([controller.signal, AbortSignal.timeout(10000)]) ?? controller.signal;
    void getSavedBasket(token, signal)
      .then(basket => { if (!controller.signal.aborted) setResult({ basket }); })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ error: error instanceof ApiError && error.status === 404 ? 'expired' : 'loadFailed' });
      });
    return () => controller.abort();
  }, [attempt]);

  const basket = result && 'basket' in result ? result.basket : undefined;
  const error = result && 'error' in result ? result.error : undefined;

  function openBasket() {
    if (!basket || !hydrated) return;
    if (!restored) {
      restoreCart(basket.items, basket.delivery);
      setRestored(true);
    }
    window.dispatchEvent(new Event('openCart'));
  }

  return (
    <section className={styles.savedBasket}>
      <h1>{labels.savedTitle}</h1>
      {!result && <p role="status">{labels.loading}</p>}
      {error && <p role="status">{labels[error]}</p>}
      {error === 'loadFailed' && <Button variant="secondary" onClick={() => { setResult(undefined); setAttempt(value => value + 1); }}>{labels.retry}</Button>}
      {basket && <>
        <ul className={styles.lines}>
          {basket.items.map((item, index) => (
            <li key={`${item.productId || item.bundleId}:${item.colour}:${item.size}:${index}`}>
              <span>{item.name}{(item.colour || item.size) && <small>{[item.colour, item.size].filter(Boolean).join(' / ')}</small>}</span>
              <span>× {item.quantity}</span>
            </li>
          ))}
        </ul>
        <p>{labels.review}</p>
        {!restored && cart.length > 0 && <p>{labels.replace}</p>}
        <Button onClick={openBasket} disabled={!hydrated}>{restored ? cartCopy.title : labels.restore}</Button>
      </>}
      <Link href={localeHref(locale, '/shop')}>{cartCopy.continueShopping}</Link>
    </section>
  );
}
