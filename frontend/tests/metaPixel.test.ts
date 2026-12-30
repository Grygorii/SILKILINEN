import { afterEach, expect, it, vi } from 'vitest';
import { COOKIE_CONSENT_STORAGE_KEY } from '@/lib/analyticsConsent';

async function setup(consent: string, marketing = false, id = '123456789') {
  vi.stubEnv('NEXT_PUBLIC_META_PIXEL_ID', id);
  const getItem = (key: string) => key === COOKIE_CONSENT_STORAGE_KEY ? consent : JSON.stringify({ marketing });
  const location = { pathname: '/', search: '', hash: '' };
  const appendChild = vi.fn();
  vi.stubGlobal('window', { localStorage: { getItem }, location });
  vi.stubGlobal('document', { head: { appendChild }, createElement: () => ({}) });
  return { ...await import('@/lib/metaPixel'), appendChild, location };
}
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });
it.each(['rejected','customised','unknown'])('does not load Meta without marketing permission (%s)', async consent => {
  const { metaEvent, appendChild } = await setup(consent);
  expect(metaEvent('PageView')).toBe(false);
  expect(appendChild).not.toHaveBeenCalled();
});
it('keeps invalid IDs disabled', async () => {
  const { metaEvent } = await setup('accepted', false, 'undefined');
  expect(metaEvent('PageView')).toBe(false);
});
it('initialises once, counts each navigation once and separates marketing from analytics', async () => {
  const { metaEvent, appendChild, location, revokeMeta } = await setup('customised', true);
  metaEvent('ViewContent');
  metaEvent('PageView');
  metaEvent('AddToCart');
  location.pathname = '/checkout';
  metaEvent('InitiateCheckout');
  location.pathname = '/success';
  metaEvent('Purchase', { value: 44, currency: 'EUR' }, 'test-event');
  expect(appendChild).toHaveBeenCalledTimes(1);
  const calls = window.fbq!.queue!;
  expect(calls.filter(c => c[0] === 'trackSingle').map(c => c[2])).toEqual(['PageView','ViewContent','AddToCart','PageView','InitiateCheckout','PageView','Purchase']);
  expect(calls.at(-1)?.[4]).toEqual({eventID:'test-event'});
  revokeMeta();
  expect(calls.some(c => c[0] === 'trackSingle')).toBe(false);
  expect(calls.at(-1)).toEqual(['consent','revoke']);
});
it('never loads the pixel on payment redirects or private account pages', async () => {
  const { metaEvent, location, appendChild } = await setup('accepted');
  location.search = '?payment_intent_client_secret=private';
  expect(metaEvent('Purchase')).toBe(false);
  location.search = '';
  location.pathname = '/account/profile';
  expect(metaEvent('PageView')).toBe(false);
  expect(appendChild).not.toHaveBeenCalled();
});
