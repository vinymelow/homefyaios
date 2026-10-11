import { notFound } from 'next/navigation';
import { DecisionCardView } from '@/components/decisions/DecisionCardView';

export const metadata = { title: 'Decisão' };

export default async function DecisionPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  // O código do cartão é o "#214": um inteiro positivo. Qualquer outra coisa nem chega à API.
  if (!/^[1-9]\d{0,9}$/.test(code)) notFound();
  return <DecisionCardView code={Number(code)} />;
}
