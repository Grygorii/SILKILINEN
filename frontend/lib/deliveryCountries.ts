// Shared by checkout and the delivery map. Keep coverage explicit; no new destinations are enabled here.
export const DELIVERY_COUNTRIES = [
  'IE',
  'GB', 'IM', 'JE', 'GG',
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR',
  'HU', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'US', 'CA', 'AU', 'NZ',
  'CH', 'NO', 'IS',
] as const;

export type PublicDeliveryMethod = {
  id: string;
  label: string;
  cost: number;
  deliveryMin: number;
  deliveryMax: number;
  tracked: boolean | null;
  freeThreshold: number | null;
};

export type PublicDelivery = {
  destinations: { country: string; region: string; methods: PublicDeliveryMethod[] }[];
  universalFreeThreshold: number | null;
};

const regions = new Intl.DisplayNames(['en-GB'], { type: 'region' });

export function deliveryCountryName(code: string) {
  return /^[A-Z]{2}$/.test(code) ? regions.of(code) || code : code;
}

export function byDeliveryCountryName(a: string, b: string) {
  return deliveryCountryName(a).localeCompare(deliveryCountryName(b));
}
