import { AdsProduct } from '@/components/ads/AdsProduct';

export const metadata = { title: 'Anúncios do produto' };

export default async function AdsProductPage({
  params,
}: {
  params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;
  return <AdsProduct productId={productId} />;
}
