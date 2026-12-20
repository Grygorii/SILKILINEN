import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ALL_LOCALES } from '@/lib/i18n';
import HolidayDispatchNotice from '@/components/HolidayDispatchNotice';

const state = vi.hoisted(() => ({ active: true }));
vi.mock('@/lib/holidayDispatch', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/holidayDispatch')>();
  return { ...original, get HOLIDAY_DISPATCH_ACTIVE() { return state.active; } };
});

describe('holiday dispatch notice', () => {
  it('discloses dispatch timing and separates it from transit in each shop language', () => {
    state.active = true;
    for (const locale of ALL_LOCALES) {
      const shown = renderToStaticMarkup(createElement(HolidayDispatchNotice, { locale }));
      expect(shown).toContain('data-holiday-dispatch');
      expect(shown).toContain('aria-label=');
      expect(shown).toContain('2027');
    }
    const en = renderToStaticMarkup(createElement(HolidayDispatchNotice));
    expect(en).toContain('Orders are open');
    expect(en).toContain('mid-January');
    expect(en).toContain('Delivery estimates start when your parcel is dispatched.');
  });

  it('renders no notice after dispatch resumes', () => {
    state.active = false;
    expect(renderToStaticMarkup(createElement(HolidayDispatchNotice))).toBe('');
  });
});
