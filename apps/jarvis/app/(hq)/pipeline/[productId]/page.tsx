import { ProductDetailView } from '@/components/pipeline/ProductDetailView';

export const metadata = { title: 'Produto' };

export default async function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  return <ProductDetailView id={productId} />;
}
