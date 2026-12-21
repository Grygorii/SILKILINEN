import { localeFromPathname, type PageLocale } from './i18n';

export type StoreNotice = {
  enabled: boolean;
  startDate: string;
  endDate: string;
  messages: Record<PageLocale, string>;
  placements: { allPages: boolean; product: boolean; checkout: boolean; cart: boolean; email?: boolean };
};

export const EMPTY_NOTICE: StoreNotice = {
  enabled: false, startDate: '', endDate: '',
  messages: { en: '', de: '', fr: '', it: '', es: '' },
  placements: { allPages: true, product: true, checkout: true, cart: true, email: false },
};

const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' });
export function noticeStatus(notice: StoreNotice, now = new Date()): 'Disabled' | 'Scheduled' | 'Expired' | 'Live' {
  if (!notice.enabled) return 'Disabled';
  const parts = Object.fromEntries(dateFormat.formatToParts(now).map(p => [p.type, p.value]));
  const day = [parts.year, parts.month, parts.day].join('-');
  if (notice.startDate && day < notice.startDate) return 'Scheduled';
  if (notice.endDate && day > notice.endDate) return 'Expired';
  return 'Live';
}

export function noticeMessage(notice: StoreNotice | null, pathname: string, placement: 'page' | 'cart', now = new Date()): string {
  if (!notice || noticeStatus(notice, now) !== 'Live') return '';
  const locale = localeFromPathname(pathname);
  const path = locale === 'en' ? pathname : pathname.slice(3) || '/';
  const p = notice.placements;
  if (placement === 'cart' ? !p.cart : !(p.allPages || (p.product && path.startsWith('/product/')) || (p.checkout && (path === '/checkout' || path.startsWith('/checkout/'))))) return '';
  return notice.messages[locale] || notice.messages.en;
}
