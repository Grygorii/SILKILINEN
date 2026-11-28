import type { PublicDelivery } from './deliveryCountries';

export async function getShippingPolicy(): Promise<PublicDelivery | null> {
  try {
    const res = await fetch(process.env.NEXT_PUBLIC_API_URL + '/api/shipping', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.destinations) ? data : null;
  } catch {
    return null;
  }
}

export async function shippingDetailsFor(productPrice: number) {
  const policy = await getShippingPolicy();
  return (policy?.destinations || []).flatMap(destination => destination.methods.map(method => {
    const free = method.freeThreshold !== null && productPrice >= method.freeThreshold;
    return {
      '@type': 'OfferShippingDetails',
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: destination.country },
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: free ? 0 : method.cost,
        currency: 'EUR',
      },
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 2, unitCode: 'DAY' },
        transitTime: { '@type': 'QuantitativeValue', minValue: method.deliveryMin, maxValue: method.deliveryMax, unitCode: 'DAY' },
      },
    };
  }));
}

export const merchantReturnPolicy = {
  '@type': 'MerchantReturnPolicy',
  applicableCountry: ['IE', 'GB', 'EU', 'US', 'CA', 'AU'],
  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 14,
  returnMethod: 'https://schema.org/ReturnByMail',
  returnFees: 'https://schema.org/FreeReturn',
};
