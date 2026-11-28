import type { BasketDeliveryPreference, CartItem } from '@/context/CartContext';
import { api } from './api';
import type { PublicDeliveryMethod } from './deliveryCountries';
import type { PageLocale } from './i18n';

type QuotedMethod = PublicDeliveryMethod & { isFree: boolean };
export type BasketQuote = {
  subtotal: number;
  discountAmount: number;
  shipping: QuotedMethod;
  shippingOptions: QuotedMethod[];
  shippingCountry: string;
  freeDeliveryThreshold: number | null;
  freeDeliveryRemaining: number | null;
  total: number;
  currencySymbol: string;
};

function basketLines(items: CartItem[]) {
  return items.map(({ productId, bundleId, name, colour, size, quantity }) =>
    ({ productId, bundleId, name, colour, size, quantity }));
}

export function quoteBasket(items: CartItem[], delivery: BasketDeliveryPreference, currency: string, signal: AbortSignal) {
  return api.post<{ orderSummary: BasketQuote }>('/api/v2/checkout/quote', {
    items: basketLines(items), shippingCountry: delivery.country, shippingMethodId: delivery.methodId, currency,
  }, { signal, credentials: 'omit' });
}

export function emailBasket(email: string, items: CartItem[], delivery: BasketDeliveryPreference, locale: PageLocale) {
  return api.post('/api/cart-recovery/save-basket', { email, items: basketLines(items), delivery, locale }, {
    signal: AbortSignal.timeout(15000), credentials: 'omit',
  });
}

export function getSavedBasket(token: string, signal: AbortSignal) {
  return api.post<{ items: CartItem[]; delivery: BasketDeliveryPreference }>('/api/cart-recovery/restore-basket',
    { token }, { signal, credentials: 'omit' });
}
