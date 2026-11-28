'use client';

import { useEffect, useState } from 'react';
import { useCart } from '@/context/CartContext';
import { useCustomer } from '@/context/CustomerContext';
import { useCurrency } from '@/context/CurrencyContext';
import { useDeliveryPolicy } from '@/lib/useFreeShipping';
import { quoteBasket, type BasketQuote } from '@/lib/basketApi';
import { basketCopy } from '@/lib/basketCopy';
import { getDictionary } from '@/lib/dictionaries';
import type { PageLocale } from '@/lib/i18n';
import UKShipBadge from './UKShipBadge';
import styles from './CartPanel.module.css';

export default function BasketDelivery({ locale, active }: { locale: PageLocale; active: boolean }) {
  const { cart, deliveryPreference, setDeliveryPreference } = useCart();
  const { customer } = useCustomer();
  const { currency, format } = useCurrency();
  const { policy, ready } = useDeliveryPolicy();
  const [result, setResult] = useState<{ key: string; quote: BasketQuote | null }>();
  const [attempt, setAttempt] = useState(0);
  const labels = basketCopy[locale];
  const copy = getDictionary(locale);
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  const destinations = [...(policy?.destinations ?? [])]
    .sort((a, b) => (names.of(a.country) || a.country).localeCompare(names.of(b.country) || b.country, locale));
  const savedCountry = customer?.defaultShippingAddress?.country?.trim().toUpperCase();
  const destination = destinations.find(row => row.country === deliveryPreference.country)
    ?? destinations.find(row => row.country === savedCountry)
    ?? destinations.find(row => row.country === 'IE')
    ?? destinations[0];
  const country = destination?.country ?? '';
  const methodId = destination?.methods.some(method => method.id === deliveryPreference.methodId)
    && deliveryPreference.country === country ? deliveryPreference.methodId : '';
  const key = JSON.stringify([country, methodId, currency, attempt,
    cart.map(({ productId, bundleId, quantity, colour, size }) => [productId, bundleId, quantity, colour, size])]);

  useEffect(() => {
    if (!active || !country || !cart.length) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const signal = AbortSignal.any?.([controller.signal, AbortSignal.timeout(10000)]) ?? controller.signal;
      void quoteBasket(cart, { country, methodId }, currency, signal)
        .then(({ orderSummary }) => {
          if (!controller.signal.aborted) setResult({ key, quote: orderSummary });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ key, quote: null });
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, cart, country, currency, key, methodId]);

  const current = result?.key === key ? result : undefined;
  const quote = current?.quote;
  const failed = (ready && !country) || (current && !quote);
  const options = quote?.shippingOptions ?? destination?.methods ?? [];
  const toFree = quote?.freeDeliveryRemaining;
  const threshold = quote?.freeDeliveryThreshold;
  const shipping = quote?.shipping;
  const amount = (value: number) => `${quote?.currencySymbol ?? ''}${value.toFixed(2)}`;
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const arrival = shipping && (shipping.deliveryMin === shipping.deliveryMax
    ? `${shipping.deliveryMin} ${shipping.deliveryMin === 1 ? labels.day : labels.days}`
    : `${shipping.deliveryMin}–${shipping.deliveryMax} ${labels.days}`);

  return <>
    {country && (
      <div className={styles.deliveryControls}>
        <label>
          <span>{labels.country}</span>
          <select value={country} onChange={event => setDeliveryPreference({ country: event.target.value, methodId: '' })}>
            {destinations.map(row => <option key={row.country} value={row.country}>{names.of(row.country) || row.country}</option>)}
          </select>
        </label>
        {options.length > 1 && (
          <label>
            <span>{labels.service}</span>
            <select value={methodId || shipping?.id || options[0].id}
              onChange={event => setDeliveryPreference({ country, methodId: event.target.value })}>
              {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
        )}
      </div>
    )}
    {quote && toFree != null && threshold != null && (toFree > 0 && threshold > 0 && !shipping?.isFree ? (
      <div className={styles.freeShipping}>
        <div className={styles.freeShippingBar} aria-hidden="true">
          <div className={styles.freeShippingFill} style={{ width: `${100 * (1 - toFree / threshold)}%` }} />
        </div>
        <p className={styles.freeShippingText}>{amount(toFree)} {copy.cart.moreForFreeShipping}</p>
      </div>
    ) : shipping?.isFree && <p className={styles.freeShippingMet}>{copy.cart.freeShippingUnlocked}</p>)}

    <div className={styles.totals} aria-live="polite" aria-busy={!failed && !quote}>
      <div className={styles.totalRow}><span>{copy.cart.subtotal}</span><span>{quote ? amount(quote.subtotal) : format(subtotal)}</span></div>
      {!!quote?.discountAmount && <div className={styles.totalRow}><span>{labels.discount}</span><span>−{amount(quote.discountAmount)}</span></div>}
      <div className={styles.totalRow}><span>{copy.cart.shipping}</span><span>{shipping ? shipping.isFree ? labels.free : amount(shipping.cost) : '—'}</span></div>
      {arrival && <div className={styles.totalRow}><span>{labels.arrival}</span><span>{arrival}</span></div>}
      <div className={styles.totalRowFinal}><span>{labels.total}</span><span>{quote ? amount(quote.total) : '—'}</span></div>
    </div>
    {!quote && <p className={styles.basketStatus} role="status">{failed ? labels.estimateFailed : labels.estimating}
      {failed && country && <button type="button" onClick={() => setAttempt(value => value + 1)}>{labels.retry}</button>}
    </p>}
    {country && <div className={styles.ukBadgeRow}><UKShipBadge country={country} /></div>}
  </>;
}
