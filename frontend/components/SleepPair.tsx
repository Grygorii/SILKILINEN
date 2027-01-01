'use client';

import { useCart, type CartItem } from '@/context/CartContext';
import Button from './ui/Button';
import Price from './Price';

export default function SleepPair({ lines }: { lines: CartItem[] }) {
  const { hydrated, cart, addToCart } = useCart();
  const missing = lines.filter(line => !cart.some(item => item.productId === line.productId));
  const total = missing.reduce((sum, item) => sum + item.price, 0);
  return (
    <Button disabled={!hydrated || !missing.length} onClick={() => missing.forEach(addToCart)}>
      {!missing.length ? 'Both pieces in your bag' : (
        <>{missing.length === 2 ? 'Add both' : 'Complete the pair'} · <Price eur={total} /></>
      )}
    </Button>
  );
}
