import { describe, expect, it } from 'vitest';
import { studioRequestUrl } from '../lib/adminApiRouting';

const page = new URL('https://shop.example/admin');
const backend = 'https://backend.example';
const resolve = (path: string) => studioRequestUrl(backend + path, page, backend);

describe('first-party admin data', () => {
  it('uses the shop session for dashboard and order requests, including query parameters', () => {
    expect(resolve('/api/admin/dashboard?force=true')?.href).toBe('https://shop.example/api/studio/admin/dashboard?force=true');
    expect(resolve('/api/orders/abc')?.pathname).toBe('/api/studio/orders/abc');
  });

  it('keeps login, storefront traffic, and other origins on their existing routes', () => {
    expect(resolve('/api/auth/login')).toBeNull();
    expect(studioRequestUrl(backend + '/api/orders', new URL('/shop', page), backend)).toBeNull();
    expect(studioRequestUrl('https://other.example/api/admin/dashboard', page, backend)).toBeNull();
  });
});
