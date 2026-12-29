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

export const DISPATCH_DAYS = { min: 1, max: 2 };

export function shippingDetailsFor(productPrice: number, policy: PublicDelivery | null) {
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
        handlingTime: { '@type': 'QuantitativeValue', minValue: DISPATCH_DAYS.min, maxValue: DISPATCH_DAYS.max, unitCode: 'DAY' },
        transitTime: { '@type': 'QuantitativeValue', minValue: method.deliveryMin, maxValue: method.deliveryMax, unitCode: 'DAY' },
      },
    };
  }));
}

export const RETURN_DAYS = 14;

export function merchantReturnPolicy(policy: PublicDelivery | null) {
  const countries = policy?.destinations.map(destination => destination.country)
    .filter(country => /^[A-Z]{2}$/.test(country));
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: countries?.length ? countries : ['IE', 'GB'],
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: RETURN_DAYS,
    returnMethod: 'https://schema.org/ReturnByMail',
    returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    itemDefectReturnFees: 'https://schema.org/FreeReturn',
  };
}

// Publish the same rates as the shipping table. Google selects the lowest
// applicable rate, so a threshold adds a free option to the base rate.
export function shippingServices(policy: PublicDelivery | null) {
  return (policy?.destinations ?? []).flatMap(({ country, methods }) => {
    if (!/^[A-Z]{2}$/.test(country)) return [];
    return methods.flatMap(({ label, cost, freeThreshold }) => {
      if (!Number.isFinite(cost) || cost < 0) return [];
      const condition = (value: number, minValue?: number) => ({
        '@type': 'ShippingConditions',
        shippingDestination: { '@type': 'DefinedRegion', addressCountry: country },
        shippingRate: { '@type': 'MonetaryAmount', currency: 'EUR', value },
        ...(minValue === undefined ? {} : {
          orderValue: { '@type': 'MonetaryAmount', currency: 'EUR', minValue },
        }),
      });
      const shippingConditions = [condition(cost)];
      if (cost > 0 && freeThreshold !== null && Number.isFinite(freeThreshold) && freeThreshold >= 0) {
        shippingConditions.push(condition(0, freeThreshold));
      }
      return [{ '@type': 'ShippingService', name: `${label} (${country})`, shippingConditions }];
    });
  });
}
