import { type ProductCardData } from './ProductCard';
import NewArrivalsCarousel from './NewArrivalsCarousel';

export async function getNewArrivals(): Promise<ProductCardData[]> {
  try {
    // Only products the admin has flagged with "Show NEW badge on storefront"
    // (isNewArrival) appear here, in catalogue order.
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_API_URL}/api/products?isNew=true&sort=-createdAt&limit=24`,
      { next: { revalidate: 120 } }
    );
    if (!res.ok) return [];
    const products = await res.json();
    return Array.isArray(products) ? products : [];
  } catch {
    return [];
  }
}

export default function NewArrivals({ products }: { products: ProductCardData[] }) {
  if (products.length === 0) return null;
  return <NewArrivalsCarousel products={products} />;
}
