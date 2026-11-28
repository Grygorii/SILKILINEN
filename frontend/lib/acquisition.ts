type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Entry = { search: string; referrer: string; hostname: string };
type Input = Entry & { pathname: string };

const clean = (value: string | null, limit = 200) => (value || '').trim().replace(/[\u0000-\u001f]/g, '').slice(0, limit);
const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '');
const SOCIAL_HOSTS: [string, string][] = [
  ['facebook.com', 'facebook'], ['fb.com', 'facebook'], ['instagram.com', 'instagram'],
  ['tiktok.com', 'tiktok'], ['pinterest.com', 'pinterest'], ['pin.it', 'pinterest'],
  ['twitter.com', 'twitter'], ['x.com', 'twitter'], ['t.co', 'twitter'],
];
const SEARCH_HOSTS: [string, string][] = [
  ['bing.com', 'bing'], ['yahoo.com', 'yahoo'], ['duckduckgo.com', 'duckduckgo'], ['baidu.com', 'baidu'],
];
const matchesHost = (host: string, domain: string) => host === domain || host.endsWith('.' + domain);

export function classifyAcquisition(input: Entry) {
  const params = new URLSearchParams(input.search);
  const tagged = clean(params.get('utm_source'), 100).toLowerCase();
  let source = tagged || 'direct';
  let medium = tagged ? clean(params.get('utm_medium')) || 'none' : 'none';
  let referrer = '';

  try {
    const url = new URL(input.referrer);
    const host = bareHost(url.hostname);
    if (['http:', 'https:'].includes(url.protocol)
      && host !== bareHost(input.hostname) && !matchesHost(host, 'silkilinen.com')) {
      referrer = url.origin;
      if (!tagged) {
        const google = /(?:^|\.)google\.(?:com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/.test(host);
        const search = SEARCH_HOSTS.find(([domain]) => matchesHost(host, domain));
        const social = SOCIAL_HOSTS.find(([domain]) => matchesHost(host, domain));
        source = google ? 'google' : search?.[1] || social?.[1] || host;
        medium = google || search ? 'organic' : social ? 'social' : 'referral';
      }
    }
  } catch { /* A missing referrer leaves the source unclassified. */ }

  return { source, medium, referrer, tagged: Boolean(tagged), campaign: tagged ? clean(params.get('utm_campaign')) || 'none' : 'none' };
}

export function captureAcquisition(storage: Store, input: Input): void {
  try {
    const values = classifyAcquisition(input);
    if (!values.tagged && storage.getItem('attr_source')) return;
    storage.setItem('attr_medium', values.medium);
    storage.setItem('attr_campaign', values.campaign);
    storage.setItem('attr_referrer', values.referrer);
    storage.setItem('attr_landing', clean(input.pathname, 400));
    storage.setItem('attr_source', values.source);
  } catch { /* Optional attribution must not break browsing or checkout. */ }
}
