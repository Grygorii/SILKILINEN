import type { ProductCardData } from '@/components/ProductCard';

// The cream edit uses stable catalogue IDs. Only offer both when each
// piece has one unambiguous selection and a positive stock count.
export const pairIds = ['6a1c5cd69102c3cdf59a6399', '6a4044281aafacd22bcc595e'];
export type Piece = ProductCardData & {
  totalStock?: number;
  stockLevel?: number;
  inStock?: boolean;
  variants?: { stockLevel?: number; size?: string; colour?: string }[];
};

export function creamPair(items: Piece[]) {
  return pairIds.flatMap(id => {
    const p = items.find(item => item._id === id);
    if (!p || p.inStock === false || !p.images?.[0]?.url || !(p.price > 0) ||
        (p.sizes?.length ?? 0) > 1 || (p.colours?.length ?? 0) > 1 ||
        (p.variants?.length ?? 0) > 1) return [];
    const variant = p.variants?.[0];
    const total = p.totalStock ?? p.stockLevel ?? variant?.stockLevel ?? 0;
    const stock = variant ? Math.min(total, variant.stockLevel ?? 0) : total;
    if (!(stock > 0)) return [];
    return [{ productId: id, quantity: 1, stock, price: Number(p.price), name: p.name,
      size: p.sizes?.[0] || variant?.size || '', colour: p.colours?.[0] || variant?.colour || '',
      image: p.images[0].url }];
  });
}

export function usesBodyChart(sizes: string[]) {
  return sizes.length > 0 && sizes.every(s => /^(?:XS|S|M|L|XL)$/i.test(s.trim()));
}

// Preserve exact catalogue wording. Never infer a body size from a cut.
export function fitFromDetails(description?: string) {
  return description?.split(/\r?\n/).map(s => s.trim()).find(s =>
    s.length < 85 && /^(?:mid.thigh|above.knee|knee.length|ankle.length|full.length|relaxed fit|oversized fit|\d+\s*(?:cm|in)\b)/i.test(s));
}
