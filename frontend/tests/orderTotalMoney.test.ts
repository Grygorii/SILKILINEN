import { describe, expect, it } from 'vitest';
import { orderTotalMoney } from '../lib/orderMoney';

describe('customer order totals', () => {
  it('displays the amount actually charged, including the delivery already in the total', () => {
    expect(orderTotalMoney({ displayCurrency: 'GBP', exchangeRate: 0.84, total: 178, chargedTotal: 149.52, shippingCost: 18 })).toBe('£149.52');
    expect(orderTotalMoney({ total: 53.99, shippingCost: 4.99 })).toBe('€53.99');
  });

  it('reconstructs older orders without a stored total', () => {
    expect(orderTotalMoney({ subtotal: 50, discountAmount: 5, shippingCost: 4.99 })).toBe('€49.99');
  });
});
