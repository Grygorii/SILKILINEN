'use client';

import { useEffect, useState } from 'react';
import { DELIVERY_COUNTRIES, type PublicDelivery } from './deliveryCountries';

let cached: PublicDelivery | null = null;
let fetchedAt = 0;
let inflight: Promise<PublicDelivery | null> | null = null;
const FRESH_MS = 30_000;

function fetchDelivery(): Promise<PublicDelivery | null> {
  if (cached && Date.now() - fetchedAt < FRESH_MS) return Promise.resolve(cached);
  if (inflight) return inflight;
  inflight = fetch(process.env.NEXT_PUBLIC_API_URL + '/api/shipping', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    .then(async response => {
      if (!response.ok) return null;
      const data = await response.json();
      if (!Array.isArray(data?.destinations)) return null;
      cached = data;
      fetchedAt = Date.now();
      return cached;
    })
    .catch(() => null)
    .finally(() => { inflight = null; });
  return inflight;
}

export function useDeliveryPolicy() {
  const [state, setState] = useState<{ policy: PublicDelivery | null; ready: boolean }>({ policy: null, ready: false });
  useEffect(() => {
    let alive = true;
    function refresh() {
      void fetchDelivery().then(policy => { if (alive) setState({ policy, ready: true }); });
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => { alive = false; window.removeEventListener('focus', refresh); };
  }, []);
  return state;
}

export function useDeliveryCountries() {
  const { policy, ready } = useDeliveryPolicy();
  return { countries: policy ? policy.destinations.map(entry => entry.country) : DELIVERY_COUNTRIES, policy, ready };
}

export function useFreeShippingThreshold(country?: string | null): number | null {
  const { policy } = useDeliveryPolicy();
  if (!policy) return null;
  const destination = country && policy.destinations.find(entry => entry.country === country);
  if (!destination) return country ? null : policy.universalFreeThreshold;
  const thresholds = destination.methods.flatMap(method => method.cost === 0 ? [0] : method.freeThreshold === null ? [] : [method.freeThreshold]);
  return thresholds.length ? Math.min(...thresholds) : null;
}
