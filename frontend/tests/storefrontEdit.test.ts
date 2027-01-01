import { describe, it, expect } from 'vitest';
import { creamPair, pairIds, usesBodyChart, fitFromDetails } from '@/lib/storefrontEdit';

describe('product discovery', () => {
  it('only offers the chart for matching body sizes', () => {
    expect(usesBodyChart(['XS','M','XL'])).toBe(true);
    for (const sizes of [[], ['One Size'], ['50x75 cm'], ['S','XXL']]) expect(usesBodyChart(sizes)).toBe(false);
  });
  it('keeps the original fit wording without guessing', () => {
    expect(fitFromDetails('The Details\nMid-thigh / above-knee length\none size')).toBe('Mid-thigh / above-knee length');
    expect(fitFromDetails('One Size')).toBeUndefined();
  });
  it('requires both stocked products and respects current prices', () => {
    const pieces = pairIds.map((_id,i) => ({_id, name: 'Silk', price: 44+i, images: [{url:'image'}], totalStock: 2}));
    expect(creamPair(pieces).map(p=>p.price)).toEqual([44,45]);
    expect(creamPair([pieces[0], pieces[0]])).toHaveLength(1);
    expect(creamPair([{...pieces[0],variants:[{stockLevel:0}]},pieces[1]])).toHaveLength(1);
    expect(creamPair([{...pieces[0],sizes:['S','M']},pieces[1]])).toHaveLength(1);
    expect(creamPair([])).toHaveLength(0);
  });
});
