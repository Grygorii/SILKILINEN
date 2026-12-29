import { expect, it } from 'vitest';
import { merchantReturnPolicy, shippingServices, shippingDetailsFor } from '@/lib/shippingSchema';

const standard = { id: 'std', label: 'Standard', cost: 7, freeThreshold: 150, tracked: false, deliveryMin: 3, deliveryMax: 5 };
const policy = { universalFreeThreshold: null, destinations: [
  { country: 'IE', region: 'Ireland', methods: [standard, { ...standard, id: 'tracked', label: 'Tracked', cost: 9, freeThreshold: null, tracked: true }] },
  { country: 'SE', region: 'Europe', methods: [{ ...standard, cost: 9.99 }] },
] };

it('matches offer rates at the free shipping threshold and keeps tracked shipping paid', () => {
  const services = shippingServices(policy);
  expect(services[0].shippingConditions[1]).toMatchObject({ orderValue: { minValue: 150, currency: 'EUR' }, shippingRate: { value: 0 } });
  expect(services[1].shippingConditions).toHaveLength(1);
  expect(services[2].shippingConditions[0]).toMatchObject({ shippingDestination: { addressCountry: 'SE' }, shippingRate: { value: 9.99 } });
  for (const price of [149.99, 150, 200]) {
    const rates = services.map(s => Math.min(...s.shippingConditions.filter(c => (c.orderValue?.minValue ?? 0) <= price).map(c => c.shippingRate.value)));
    expect(rates).toEqual(shippingDetailsFor(price, policy).map(s => s.shippingRate.value));
  }
  expect(shippingServices(null)).toEqual([]);
});

it('keeps customer-paid postal returns separate from free defective returns', () => {
  expect(merchantReturnPolicy(policy)).toMatchObject({
    applicableCountry: ['IE', 'SE'], merchantReturnDays: 14,
    returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    itemDefectReturnFees: 'https://schema.org/FreeReturn',
  });
});
