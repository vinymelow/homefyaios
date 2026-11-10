/**
 * Os textos do Product Engine (§13.2: abas Página, Fatos, Artefatos e Execuções) para o dono, em português do Brasil.
 * Quem anda a execução é o orquestrador; aqui só se traduz para a tela o que a API devolve.
 */
import type { AgentId, RunControlRefusal } from '@homefy/contracts';
import { labelOf } from './lookup';

export const AGENT_LABEL: Record<AgentId, string> = {
  A0: 'Alfred (chefe de gabinete)',
  A1: 'Analista de Produto',
  A2: 'Pesquisador de Mercado',
  A3: 'Estrategista e Redator',
  A4: 'Construtor de Página',
  A5: 'Auditor',
  A6: 'Diretor de Criação',
  A7: 'Estrategista de Anúncios',
  A8: 'Analista de Insights',
  A9: 'Redator de Retenção',
  A10: 'Instrutor',
  A11: 'Research (garimpo)',
};

export const RUN_STATE_LABEL = {
  running: 'Em andamento',
  waiting: 'Esperando',
  blocked: 'Bloqueada',
  done: 'Concluída',
  failed: 'Falhou',
  cancelled: 'Cancelada',
} as const;

export const STEP_STATUS_LABEL = {
  queued: 'Na fila',
  running: 'Rodando',
  succeeded: 'Concluído',
  failed: 'Falhou',
  waiting: 'Esperando',
} as const;

/** Por que um passo falhou. Motivo que o Jarvis não conhece aparece pelo código, nunca escondido. */
const FAILURE_LABEL: Record<string, string> = {
  invalid_output: 'Saída fora do contrato',
  budget_exceeded: 'Estourou o orçamento',
  error: 'Erro',
  denied: 'Negada pela política',
  rejected: 'Rejeitada por você',
  expired: 'Venceu sem resposta',
};
export const failureLabel = (code: string): string => labelOf(FAILURE_LABEL, code);

export const ARTIFACT_KIND_LABEL = {
  intel_brief: 'Relatório de inteligência',
  evidence_pack: 'Pacote de evidências',
  strategy: 'Estratégia',
  copy: 'Texto (copy)',
  html: 'Página (HTML)',
  creative_brief: 'Briefing de criativo',
  ad_plan: 'Plano de teste de anúncios',
} as const;

export const ARTIFACT_STATUS_LABEL = {
  draft: 'Rascunho',
  audited: 'Auditado',
  rejected: 'Rejeitado',
  published: 'Publicado',
} as const;

/** Duração em texto: 850 ms → "0,9 s"; 75 000 ms → "1 min 15 s". Só com inteiros. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Por que o orquestrador recusou um pedido seu de repetir ou cancelar (`run.control_resolved`). */
export const CONTROL_REFUSAL_TEXT: Record<RunControlRefusal, string> = {
  unknown_run: 'a execução não existe mais',
  wrong_product: 'a execução é de outro produto',
  not_active: 'a execução já terminou ou foi cancelada',
  not_blocked: 'a execução não está bloqueada',
  cost_cap: 'ela parou no teto de custo, e repetir gastaria de novo (confira o custo antes)',
  nothing_to_retry: 'não há passo que possa ser repetido',
};

export const CONTROL_COMMAND_LABEL = { cancel: 'cancelar', retry: 'repetir' } as const;
