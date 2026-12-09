// Install before React hydration so the first dashboard requests use the same
// first-party session cookie that the server used to render the admin page.
import { studioRequestUrl } from './lib/adminApiRouting';

const backend = process.env.NEXT_PUBLIC_API_URL;
const backendOrigin = backend ? new URL(backend, window.location.origin).origin : '';
const original = window.fetch.bind(window);
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

window.fetch = function appFetch(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  const target = studioRequestUrl(request?.url ?? String(input), window.location, backendOrigin);
  const destination = target && request ? new Request(target, request) : target ?? input;
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  if (safeMethods.has(method)) return original(destination, init);

  const headers = new Headers(init?.headers ?? request?.headers);
  if (!headers.has('X-CSRF-Token')) headers.set('X-CSRF-Token', '1');
  return original(destination, { ...init, headers });
};
