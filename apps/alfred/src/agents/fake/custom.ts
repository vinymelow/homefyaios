/**
 * O roteiro do modo falso de um agente criado pela tela (`U01`–`U99`; M11; T-1109; INV-013): chama as MESMAS ferramentas de leitura que o agente
 * de verdade recebe (`get_calendar`, `get_active_offers`) e devolve o contrato genérico dele, determinístico: `AgentNote` (o que viu e uma
 * recomendação) ou `AgentProposal` (uma decisão para o dono, sem dinheiro em jogo). O que se prova é o caminho: ferramentas, contrato, gravação,
 * custo, cartão. A pergunta do dono é instrução dele; as citações ficam em `untrusted` (INV-004).
 */
import type { AgentNote, AgentProposal } from '@homefy/contracts/agents';
import { call, clip, type FakeScript, type Json } from './common';

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const custom: FakeScript = async (ctx) => {
  const run = ctx.input.custom;
  if (!run) throw new Error('a tarefa do agente criado chegou sem a pergunta');
  const calendar: Json = await call(ctx, 'get_calendar');
  const offers: Json = await call(ctx, 'get_active_offers');
  const question = oneLine(run.ownerQuestion);
  const phases = (calendar?.currentPhases as { id: string }[] | undefined) ?? [];
  const active = (offers?.offers as { label: string }[] | undefined) ?? [];
  const phaseLine = phases.length > 0 ? phases.map((p) => p.id).join(', ') : 'nenhuma fase';
  const offerLine =
    active.length > 0 ? active.map((o) => o.label).join(', ') : 'nenhuma oferta ativa';
  const ownerNote = [
    clip(`Pergunta: ${question}`, 600),
    clip(`Hoje (${String(calendar?.today ?? '?')}): ${phaseLine}; ofertas: ${offerLine}.`, 600),
    'Resposta do modo falso (sem modelo): confira antes de agir.',
  ];

  if (run.contract === 'AgentProposal') {
    const proposal: AgentProposal = {
      title: clip(`Decidir: ${question}`, 160),
      proposal: clip(`Você decide: ${question}`, 600),
      rationale: clip(
        `Lido agora: fase ${phaseLine}; ${offerLine}. Nada é executado: a decisão é sua.`,
        1_200,
      ),
      risk: 'low',
      money_at_risk_cents: 0,
      evidence: ['get_calendar', 'get_active_offers'],
      assumptions: [],
      owner_note: ownerNote,
    };
    return proposal;
  }

  const note: AgentNote = {
    title: clip(`Sobre: ${question}`, 160),
    findings: [
      { statement: clip(`Fase de hoje: ${phaseLine}.`, 600), evidence: ['get_calendar'] },
      { statement: clip(`Ofertas: ${offerLine}.`, 600), evidence: ['get_active_offers'] },
    ],
    recommendation: active.length > 0 ? null : 'Sem oferta ativa: não prometa desconto.',
    data_gaps: [],
    owner_note: ownerNote,
  };
  return note;
};
