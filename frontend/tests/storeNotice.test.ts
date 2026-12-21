import { describe, it, expect } from 'vitest';
import { EMPTY_NOTICE, noticeStatus, noticeMessage } from '@/lib/storeNotice';
import { readFileSync } from 'node:fs';

const now = new Date('2027-07-02T12:00:00Z');
const notice = { ...EMPTY_NOTICE, enabled: true, messages: { ...EMPTY_NOTICE.messages, en: 'Holiday notice', fr: 'Avis de vacances' }, startDate: '2027-07-02', endDate: '2027-07-02' };

describe('store notice display', () => {
  it('uses locale-specific copy with English fallback', () => {
    expect(noticeMessage(notice, '/fr/product/robe', 'page', now)).toBe('Avis de vacances');
    expect(noticeMessage(notice, '/de/shop', 'page', now)).toBe('Holiday notice');
  });
  it('honours each location independently and covers each locale', () => {
    const specific = { ...notice, placements: { allPages: false, product: true, checkout: false, cart: true } };
    expect(noticeMessage(specific, '/fr/product/robe', 'page', now)).toBe('Avis de vacances');
    expect(noticeMessage(specific, '/shop', 'page', now)).toBe('');
    expect(noticeMessage(specific, '/de/checkout', 'page', now)).toBe('');
    expect(noticeMessage(specific, '/shop', 'cart', now)).toBe('Holiday notice');
  });
  it('expires on the Irish calendar and respects disabled settings', () => {
    expect(noticeStatus(notice, new Date('2027-07-01T22:59:00Z'))).toBe('Scheduled');
    expect(noticeStatus(notice, new Date('2027-07-01T23:05:00Z'))).toBe('Live');
    expect(noticeMessage(notice, '/shop', 'page', new Date('2027-07-02T23:00:00Z'))).toBe('');
    expect(noticeMessage({ ...notice, enabled: false }, '/shop', 'page', now)).toBe('');
  });
  it('provides the same notice to the page and portal shopping bag', () => {
    expect(readFileSync('app/(shop)/layout.tsx', 'utf8')).toContain('<StoreNoticeProvider>');
    expect(readFileSync('components/CartPanel.tsx', 'utf8')).toContain('<DispatchNotice placement="cart" />');
    expect(readFileSync('components/AdminLayout.tsx', 'utf8')).toContain('/admin/settings/store-notice');
  });
});
