'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useCart } from '@/context/CartContext';
import { useCustomer } from '@/context/CustomerContext';
import { useCurrency } from '@/context/CurrencyContext';
import { useDeliveryPolicy } from '@/lib/useFreeShipping';
import { quoteBasket, type BasketQuote } from '@/lib/basketApi';
import { basketCopy } from '@/lib/basketCopy';
import { getDictionary } from '@/lib/dictionaries';
import type { PageLocale } from '@/lib/i18n';
import UKShipBadge from './UKShipBadge';
import HolidayDispatchNotice from './HolidayDispatchNotice';
import styles from './CartPanel.module.css';

type Props = {
  locale: PageLocale;
  active: boolean;
  children: ReactNode;
  actions: ReactNode;
};

export default function BasketDelivery({ locale, active, children, actions }: Props) {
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
  const serviceId = methodId || shipping?.id || options[0]?.id;
  const service = options.find(option => option.id === serviceId)?.label ?? shipping?.label;
  const deliverySummary = [country && (names.of(country) || country), service, arrival].filter(Boolean).join(' · ');

  return (
    <>
      <div className={styles.content}>
        {children}
        <div className={styles.delivery}>
          {country && (
            <>
              <details className={styles.deliveryDisclosure}>
                <summary className={styles.deliverySummary}>
                  <span className={styles.deliveryHeading}>
                    <span className={styles.deliveryTitle}>{copy.cart.shipping}</span>
                    <span className={styles.deliveryEstimate}>{deliverySummary}</span>
                  </span>
                  <span className={styles.deliveryAction}>
                    {labels.changeDelivery}
                    <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
                  </span>
                </summary>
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
                      <select value={serviceId} onChange={event => setDeliveryPreference({ country, methodId: event.target.value })}>
                        {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </select>
                    </label>
                  )}
                </div>
              </details>
              <div className={styles.ukBadgeRow}><UKShipBadge country={country} /></div>
            </>
          )}

          {quote && toFree != null && threshold != null && (toFree > 0 && threshold > 0 && !shipping?.isFree ? (
            <div className={styles.freeShipping}>
              <p>{amount(toFree)} {copy.cart.moreForFreeShipping}</p>
              <div className={styles.freeShippingBar} aria-hidden="true">
                <div className={styles.freeShippingFill} style={{ width: `${100 * (1 - toFree / threshold)}%` }} />
              </div>
            </div>
          ) : shipping?.isFree && <p className={styles.freeShippingMet}>{copy.cart.freeShippingUnlocked}</p>)}

          <dl className={styles.totals} aria-live="polite" aria-busy={!failed && !quote}>
            <div className={styles.totalRow}><dt>{copy.cart.subtotal}</dt><dd>{quote ? amount(quote.subtotal) : format(subtotal)}</dd></div>
            {!!quote?.discountAmount && <div className={styles.totalRow}><dt>{labels.discount}</dt><dd>−{amount(quote.discountAmount)}</dd></div>}
            <div className={styles.totalRow}><dt>{copy.cart.shipping}</dt><dd>{shipping ? shipping.isFree ? labels.free : amount(shipping.cost) : '—'}</dd></div>
          </dl>
          {!quote && (
            <div className={styles.deliveryStatus}>
              <p className={styles.basketStatus} role="status">{failed ? labels.estimateFailed : labels.estimating}</p>
              {failed && country && <button type="button" onClick={() => setAttempt(value => value + 1)}>{labels.retry}</button>}
            </div>
          )}
        </div>
      </div>

      <div className={styles.footer}>
        <div className={styles.totalRowFinal} aria-live="polite" aria-busy={!failed && !quote}>
          <span>{labels.total}</span><span>{quote ? amount(quote.total) : '—'}</span>
        </div>
        <HolidayDispatchNotice locale={locale} />
        {actions}
      </div>
    </>
  );
}
