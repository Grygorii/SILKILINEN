// Only mirror API groups used by the admin UI. Sign-in keeps its existing
// one-time bootstrap exchange with the backend.
export const adminApiScopes = [
  'admin', 'orders', 'users', 'products', 'categories', 'promo-codes',
  'content', 'instagram', 'ai-models', 'ai-photos', 'settings', 'faq', 'size-chart',
];

export function studioRequestUrl(rawUrl: string, page: Location | URL, backendOrigin: string) {
  if (!backendOrigin || !(page.pathname === '/admin' || page.pathname.startsWith('/admin/'))) return null;
  const url = new URL(rawUrl, page.href);
  if (url.origin !== backendOrigin) return null;
  const [, api, scope] = url.pathname.split('/');
  if (api !== 'api' || !adminApiScopes.includes(scope)) return null;
  return new URL('/api/studio' + url.pathname.slice(4) + url.search, page.origin);
}
