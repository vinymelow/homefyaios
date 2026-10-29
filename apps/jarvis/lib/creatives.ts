/**
 * Os textos e as contas da tela Criativos (§13.5, M5), para o dono, em português do Brasil. Funções PURAS: o que o vídeo é, em que
 * estado está e o que se pode fazer com ele vêm prontos da Alfred (`CreativeView`); aqui só se traduz, se agrupa e se soma.
 *
 * Dinheiro é micro-dólar inteiro (INV-010) e a estimativa sobe para o centavo seguinte: o dono nunca vê um número abaixo do que
 * a conta pode dar. Nada que veio do provedor chega aqui como texto (INV-004): só o que a Alfred mediu e escreveu.
 */
import {
  microsToCentsCeil,
  type CheckId,
  type CheckResult,
  type CreativeCheck,
  type CreativeStatus,
  type CreativesOptionsResponse,
  type CreativeView,
  type RejectedBy,
  type ReviewReason,
  type ReviewRequiredReason,
  type VideoProviderId,
} from '@homefy/contracts';
import { labelOf } from './lookup';

export const CREATIVE_STATUS_LABEL: Record<CreativeStatus, string> = {
  planned: 'Planejado',
  requested: 'Pedido ao provedor',
  generating: 'Gerando',
  generated: 'Gerado, esperando as checagens',
  checked: 'Checado, esperando o Auditor',
  in_review: 'Na sua revisão',
  approved: 'Aprovado',
  rejected: 'Rejeitado',
  failed: 'Falhou',
  denied: 'Negado pela política',
  cancelled: 'Cancelado',
};

/** Uma palavra só, para a célula da matriz (o texto completo fica no título e na leitura de tela). */
export const CREATIVE_STATUS_SHORT: Record<CreativeStatus, string> = {
  planned: 'Planejado',
  requested: 'Pedido',
  generating: 'Gerando',
  generated: 'Gerado',
  checked: 'Checado',
  in_review: 'Revisar',
  approved: 'Aprovado',
  rejected: 'Rejeitado',
  failed: 'Falhou',
  denied: 'Negado',
  cancelled: 'Cancelado',
};

export const CHECK_LABEL: Record<CheckId, string> = {
  'CK-FORMAT': 'Formato do arquivo',
  'CK-ASPECT': 'Proporção 9:16',
  'CK-DURATION': 'Duração',
  'CK-SIZE': 'Tamanho do arquivo',
  'CK-AUDIO': 'Áudio',
  'CK-SCRIPT': 'Roteiro sem frase proibida',
  'CK-DISCLOSURE': 'Divulgação de IA',
  'CK-NAME': 'Nome do criativo',
  'CK-PRODUCT': 'Produto certo no vídeo',
  'CK-TEXT': 'Texto na tela legível',
  'CK-BRANDS': 'Sem marca de terceiros',
};
export const checkLabel = (id: string): string => labelOf(CHECK_LABEL, id);

export const CHECK_RESULT_LABEL: Record<CheckResult, string> = {
  pass: 'passou',
  fail: 'reprovou',
  unknown: 'não verificado',
};

export const REVIEW_REASON_LABEL: Record<ReviewReason, string> = {
  wrong_product: 'Produto errado',
  illegible_text: 'Texto ilegível',
  claim: 'Promessa proibida (claim)',
  artificial_look: 'Aparência artificial',
  other: 'Outro motivo',
};

/** Na ordem das teclas 1 a 5 do modo revisão. */
export const REVIEW_REASON_ORDER: readonly ReviewReason[] = [
  'wrong_product',
  'illegible_text',
  'claim',
  'artificial_look',
  'other',
];

/** Por que o vídeo está esperando o dono (`decideReview`, G-109). */
export const REVIEW_REQUIRED_LABEL: Record<ReviewRequiredReason, string> = {
  first_in_category: 'Um dos primeiros vídeos desta categoria: você vê todos',
  sampled: 'Escolhido na amostra de revisão',
  visual_unverified: 'Ninguém olhou os quadros deste vídeo: só você pode',
  rejection_rate_high: 'Você tem rejeitado muito nesta categoria: voltou a ver todos',
  appealed: 'Você pediu recurso do veredito do Auditor',
};

export const REJECTED_BY_LABEL: Record<RejectedBy, string> = {
  checks: 'Reprovado nas checagens automáticas',
  auditor: 'Rejeitado pelo Auditor',
  owner: 'Rejeitado por você',
};

export const AUDIT_VERDICT_LABEL = {
  PASS: 'Auditor: passou',
  REWORK: 'Auditor: refazer',
  BLOCK: 'Auditor: bloqueou',
} as const;

export const PROVIDER_LABEL: Record<VideoProviderId, string> = {
  kling: 'Kling',
  veo: 'Veo (Google)',
  dreamina: 'Dreamina (Seedance)',
  fake: 'Simulado',
};
export const providerLabel = (id: string): string => labelOf(PROVIDER_LABEL, id);

/** Os passos de `PLB-CREATIVE-001` em palavras. */
export const RUN_STEP_LABEL: Record<string, string> = {
  brief: 'O Diretor de Criação está escrevendo os roteiros',
  script_audit: 'O Auditor está lendo os roteiros',
  approve_round: 'Esperando a sua aprovação da rodada',
  produce: 'Os vídeos estão sendo gerados',
  review: 'Esperando a sua revisão',
};

export const runStepText = (step: string | null): string =>
  step === null ? 'Rodada em andamento' : labelOf(RUN_STEP_LABEL, step);

/**
 * O vídeo não é de verdade: veio do provedor falso, ou de qualquer provedor com conectores falsos (o `fake-video` fala os protocolos da
 * Kling e do Veo). A Alfred diz (`CreativeView.simulated`); nenhuma tela pode dizer que é de verdade (ADR-041 ponto 13; INV-013).
 */
export const isSimulated = (creative: Pick<CreativeView, 'simulated'>): boolean =>
  creative.simulated;

export interface ChecksSummary {
  pass: number;
  fail: number;
  unknown: number;
  total: number;
}

export function checksSummary(checks: readonly CreativeCheck[]): ChecksSummary {
  const summary: ChecksSummary = { pass: 0, fail: 0, unknown: 0, total: checks.length };
  for (const check of checks) summary[check.result] += 1;
  return summary;
}

/** O que se pode fazer com o vídeo agora (a Alfred confere de novo ao gravar; isto só decide quais botões mostrar). */
export const canApprove = (creative: Pick<CreativeView, 'status'>): boolean =>
  creative.status === 'in_review';
export const canReject = (creative: Pick<CreativeView, 'status'>): boolean =>
  creative.status === 'in_review' || creative.status === 'approved';
export const canAppeal = (creative: Pick<CreativeView, 'status' | 'rejectedBy'>): boolean =>
  creative.status === 'rejected' && creative.rejectedBy === 'auditor';

/** "Organizador - tests: se mostrar o antes e depois convence" → o nome e o que o conceito testa. */
export function splitAngle(angle: string): { name: string; tests: string | null } {
  const at = angle.indexOf(' - tests:');
  if (at < 0) return { name: angle, tests: null };
  const tests = angle.slice(at + ' - tests:'.length).trim();
  return { name: angle.slice(0, at).trim(), tests: tests === '' ? null : tests };
}

const orderOf = (id: string): number => Number(id.replace(/\D/g, '')) || 0;

export interface MatrixRow {
  conceptId: string;
  /** As cinco escolhas do conceito (o que o vídeo testa). */
  angle: string;
  format: string;
  persona: string;
  setting: string;
  proofType: string;
  /** Os vídeos de cada gancho (mais de um quando dois provedores fizeram o mesmo roteiro), do v1 em diante. */
  cells: Record<string, CreativeView[]>;
}

export interface Matrix {
  /** `h1`, `h2`, `h3`… em ordem. */
  hooks: string[];
  rows: MatrixRow[];
}

/** A matriz do produto: conceitos nas linhas, ganchos nas colunas (§13.5). */
export function buildMatrix(items: readonly CreativeView[]): Matrix {
  const hooks = new Set<string>();
  const rows = new Map<string, MatrixRow>();
  for (const item of items) {
    hooks.add(item.hookId);
    let row = rows.get(item.conceptId);
    if (!row) {
      row = {
        conceptId: item.conceptId,
        angle: item.angle,
        format: item.format,
        persona: item.persona,
        setting: item.setting,
        proofType: item.proofType,
        cells: {},
      };
      rows.set(item.conceptId, row);
    }
    (row.cells[item.hookId] ??= []).push(item);
  }
  for (const row of rows.values()) {
    for (const cell of Object.values(row.cells)) {
      cell.sort((a, b) => a.variant - b.variant || a.provider.localeCompare(b.provider));
    }
  }
  return {
    hooks: [...hooks].sort((a, b) => orderOf(a) - orderOf(b)),
    rows: [...rows.values()].sort((a, b) => orderOf(a.conceptId) - orderOf(b.conceptId)),
  };
}

export interface CountGroups {
  inProduction: number;
  inReview: number;
  approved: number;
  rejected: number;
  notDelivered: number;
}

/** Os onze estados em cinco grupos que o dono entende. */
export function countGroups(counts: Record<CreativeStatus, number>): CountGroups {
  return {
    inProduction:
      counts.planned + counts.requested + counts.generating + counts.generated + counts.checked,
    inReview: counts.in_review,
    approved: counts.approved,
    rejected: counts.rejected,
    notDelivered: counts.failed + counts.denied + counts.cancelled,
  };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "6 na sua revisão · 4 em produção · 1 aprovado · 3 rejeitados" (só o que não é zero). */
export function describeCounts(groups: CountGroups): string {
  const parts = [
    groups.inReview > 0 ? `${groups.inReview} na sua revisão` : null,
    groups.inProduction > 0 ? `${groups.inProduction} em produção` : null,
    groups.approved > 0 ? plural(groups.approved, 'aprovado', 'aprovados') : null,
    groups.rejected > 0 ? plural(groups.rejected, 'rejeitado', 'rejeitados') : null,
    groups.notDelivered > 0 ? `${groups.notDelivered} não saíram` : null,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? 'Nenhum vídeo ainda' : parts.join(' · ');
}

export interface RoundEstimate {
  /** Quantos vídeos a rodada pede, por provedor (conceitos × ganchos). Os conceitos de criador de verdade não são gerados. */
  videosPerProvider: number;
  /** Em centavos, para cima: o mínimo (todos de duração mínima) e o máximo (todos de duração máxima). */
  minCents: number;
  maxCents: number;
}

/**
 * Quanto uma rodada pode custar em vídeo, no PIOR caso (todos os vídeos de todos os provedores pedidos, sem descontar o que a
 * política ou os seus tetos cortarem): preço por segundo × a menor e a maior duração que o provedor aceita. Inteiros, sem ponto
 * flutuante, arredondado para cima (INV-010). É estimativa: o custo de verdade só entra no livro depois que o vídeo existe.
 */
export function roundEstimate(
  options: Pick<CreativesOptionsResponse, 'concepts' | 'hooksPerConcept' | 'providers'>,
  selected: readonly VideoProviderId[],
): RoundEstimate {
  const videosPerProvider = options.concepts * options.hooksPerConcept;
  let minMicros = 0;
  let maxMicros = 0;
  for (const id of selected) {
    const provider = options.providers.find((candidate) => candidate.id === id);
    if (!provider) continue;
    const shortest = Math.min(...provider.allowedSeconds);
    const longest = Math.max(...provider.allowedSeconds);
    minMicros += provider.pricePerSecondUsdMicros * shortest * videosPerProvider;
    maxMicros += provider.pricePerSecondUsdMicros * longest * videosPerProvider;
  }
  return {
    videosPerProvider,
    minCents: microsToCentsCeil(minMicros),
    maxCents: microsToCentsCeil(maxMicros),
  };
}

/** Segundos de um vídeo como o dono fala: 9,6 s → "10 s" (a duração real vem em ms da sondagem do arquivo). */
export const durationText = (durationMs: number): string => `${Math.round(durationMs / 1000)} s`;
