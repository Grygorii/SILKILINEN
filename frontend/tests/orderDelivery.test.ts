import { describe, expect, it } from 'vitest';
import { orderDeliveryAddress, orderReference } from '../lib/orderDelivery';

describe('admin order delivery address', () => {
  it('copies the delivery recipient and each postal line without the buyer name', () => {
    expect(orderDeliveryAddress({
      name: ' Gift Recipient ', line1: '14 Sample Lane', line2: 'Flat 2',
      city: 'Galway', state: 'Co. Galway', postalCode: 'H91 X000', country: 'ie',
    }, 'Account Owner')).toEqual({
      recipient: 'Gift Recipient',
      locality: 'Galway, Co. Galway, Ireland',
      lines: ['14 Sample Lane', 'Flat 2', 'Galway', 'Co. Galway', 'H91 X000', 'Ireland'],
      copyText: 'Gift Recipient\n14 Sample Lane\nFlat 2\nGalway\nCo. Galway\nH91 X000\nIreland',
    });
  });

  it('keeps available legacy address fields and ignores whitespace-only lines', () => {
    expect(orderDeliveryAddress({
      name: ' ', line1: ' Apartment 3\r\nSample Building ', line2: ' ',
      county: 'London', postal_code: 'SW1A 1AA', country: 'United Kingdom',
    }, 'Buyer Example').copyText).toBe('Buyer Example\nApartment 3\nSample Building\nLondon\nSW1A 1AA\nUnited Kingdom');
  });

  it('leaves the clipboard text empty when there is no postal address', () => {
    expect(orderDeliveryAddress(null, 'Buyer Example').copyText).toBe('');
    expect(orderDeliveryAddress({ name: 'Recipient' }).copyText).toBe('');
  });

  it('uses the saved order reference, with an ID suffix for older orders', () => {
    const _id = '0123456789012345ab12cdef';
    expect(orderReference({ _id, orderNumber: ' SL-202611-DEMO ' })).toBe('SL-202611-DEMO');
    expect(orderReference({ _id })).toBe('AB12CDEF');
  });
});
