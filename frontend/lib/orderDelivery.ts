import { deliveryCountryName } from './deliveryCountries';

export type ShippingAddress = {
  name?: string | null;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  county?: string | null;
  postalCode?: string | null;
  postcode?: string | null;
  postal_code?: string | null;
  country?: string | null;
};

export function orderReference(order: { _id: string; orderNumber?: string | null }) {
  return order.orderNumber?.trim() || order._id.slice(-8).toUpperCase();
}

export function orderDeliveryAddress(address?: ShippingAddress | null, customerName?: string | null) {
  const recipient = address?.name?.trim() || customerName?.trim() || '';
  const city = address?.city?.trim();
  const region = address?.state?.trim() || address?.county?.trim();
  const postalCode = address?.postalCode?.trim() || address?.postcode?.trim() || address?.postal_code?.trim();
  const countryValue = address?.country?.trim() || '';
  const country = /^[A-Za-z]{2}$/.test(countryValue)
    ? deliveryCountryName(countryValue.toUpperCase())
    : countryValue;
  const lines = [address?.line1, address?.line2, city, region, postalCode, country]
    .flatMap(value => value?.split(/\r?\n/).map(line => line.trim()).filter(Boolean) || []);
  const locality = [city, region, country].filter(Boolean).join(', ');

  return {
    recipient,
    lines,
    locality,
    copyText: lines.length ? [recipient, ...lines].filter(Boolean).join('\n') : '',
  };
}
