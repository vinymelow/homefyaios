import { ProductCreatives } from '@/components/creatives/ProductCreatives';

export const metadata = { title: 'Criativos do produto' };

export default async function ProductCreativesPage({
  params,
}: {
  params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;
  return <ProductCreatives productId={productId} />;
}
