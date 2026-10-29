import { notFound } from 'next/navigation';
import { AgentDetailView } from '@/components/agents/AgentDetailView';

export const metadata = { title: 'Agente' };

export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A0 a A10 (do pacote) ou U01 a U99 (criados pela tela): qualquer outra coisa nem chega à API.
  if (!/^(A([0-9]|10)|U(0[1-9]|[1-9][0-9]))$/.test(id)) notFound();
  return <AgentDetailView id={id} />;
}
