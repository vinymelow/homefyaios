import { ProductDetailView } from '@/components/pipeline/ProductDetailView';
import { parseTab, parseVersion } from '@/lib/product-tabs';

export const metadata = { title: 'Produto' };

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ productId: string }>;
  searchParams: Promise<{ aba?: string; versao?: string }>;
}) {
  const { productId } = await params;
  const { aba, versao } = await searchParams;
  return (
    <ProductDetailView id={productId} initialTab={parseTab(aba)} versionId={parseVersion(versao)} />
  );
}
