import type { Metadata } from 'next';
import RestoreBasket from './RestoreBasket';

export const metadata: Metadata = {
  title: 'Saved basket',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function SavedBasketPage() {
  return <RestoreBasket />;
}
