/**
 * Os textos e as regras puras da tela Anúncios (M6, T-610; ADR-047 pontos 1 e 10). Tudo o que vem da Meta (nomes de campanha, conjunto e
 * anúncio) é dado NÃO CONFIÁVEL (INV-004): a tela só o mostra como texto. Dinheiro em centavos inteiros e razões em milésimos ou
 * pontos-base (INV-010): aqui só se formata.
 */
import type {
  AdEntityStatus,
  AdLevel,
  AdsMetricsTotals,
  E1Rule,
  E1State,
  ShadowAction,
  ShadowAnswer,
} from '@homefy/contracts/ads';
import { formatCents } from './format';

export const E1_STATE_LABEL: Record<E1State, string> = {
  TEST: 'Em teste',
  LEARN: 'Aprendendo',
  SCALE_CANDIDATE: 'Candidato a escalar',
  SCALE: 'Escalando',
  FATIGUE: 'Cansado',
  KILL: 'Para cortar',
  PAUSED_STOCK: 'Pausado por estoque',
};

export const ENTITY_STATUS_LABEL: Record<AdEntityStatus, string> = {
  paused: 'Pausado',
  active: 'Ativo',
  archived: 'Arquivado',
  unknown: 'Estado desconhecido',
};

export const LEVEL_LABEL: Record<AdLevel, string> = {
  campaign: 'Campanha',
  adset: 'Conjunto',
  ad: 'Anúncio',
};

/** A regra do E1 em uma frase curta para o dono. */
export const RULE_LABEL: Record<E1Rule, string> = {
  'kill.no_purchase': 'Cortar quem gasta sem comprar',
  'kill.cpa_over': 'Cortar quando o CPA passa do limite',
  'learn.min_purchases': 'Promover a candidato com compras suficientes',
  'scale.step': 'Aumentar a verba um passo',
  'scale.blocked_divergence': 'Segurar a escala por rastreio divergente',
  'fatigue.ctr_drop': 'Pedir criativo novo quando o CTR cai',
  'stock.paused': 'Pausar por falta de estoque',
};

/** O que o E1 faria, no condicional: em modo sombra nada acontece. */
export const SHADOW_ACTION_LABEL: Record<ShadowAction, string> = {
  pause: 'Pausaria',
  scale_up: 'Aumentaria a verba',
  scale_hold: 'Seguraria a verba',
  request_creative: 'Pediria criativo novo',
  promote: 'Marcaria como candidato a escalar',
  check_tracking: 'Pediria para conferir o rastreio',
};

export const ANSWER_LABEL: Record<ShadowAnswer, string> = {
  agree: 'Concordo',
  disagree: 'Não concordo',
  defer: 'Adiar',
};

/** Há quanto tempo foi a última coleta, em palavras curtas. */
export function ageLabel(minutes: number | null): string {
  if (minutes === null) return 'nunca lida';
  if (minutes < 1) return 'agora há pouco';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `há ${hours} h`;
  return `há ${Math.floor(hours / 24)} dias`;
}

/** ROAS em milésimos → `2,8×` (uma casa, para baixo). */
export function roasLabel(milli: number | null): string {
  if (milli === null) return '—';
  const tenths = Math.floor(milli / 100);
  return `${Math.floor(tenths / 10)},${tenths % 10}×`;
}

/** Pontos-base → `12,3%` (uma casa, para baixo). */
export function bpsLabel(bps: number | null): string {
  if (bps === null) return '—';
  const tenths = Math.floor(bps / 10);
  return `${Math.floor(tenths / 10)},${tenths % 10}%`;
}

/** Pontos-base de concordância como o dono lê: `85%` (inteiro, para baixo). */
export const agreementLabel = (bps: number | null): string =>
  bps === null ? 'sem respostas' : `${Math.floor(bps / 100)}%`;

export const cpaLabel = (cents: number | null): string =>
  cents === null ? 'sem compras' : formatCents(cents);

/** O CPA contra o equilíbrio (o que o produto aguenta pagar por compra). `below` é melhor: paga a compra e sobra margem. */
export type CpaVerdict =
  { kind: 'unknown'; text: string } | { kind: 'below' | 'above'; text: string };

export function cpaVersusBreakeven(
  metrics: Pick<AdsMetricsTotals, 'cpaCents' | 'purchases'>,
  breakevenCpaCents: number | null,
): CpaVerdict {
  if (breakevenCpaCents === null) return { kind: 'unknown', text: 'Falta definir a margem' };
  if (metrics.cpaCents === null) return { kind: 'unknown', text: 'Ainda sem compras' };
  const diff = metrics.cpaCents - breakevenCpaCents;
  return diff <= 0
    ? { kind: 'below', text: `${formatCents(-diff)} abaixo do equilíbrio` }
    : { kind: 'above', text: `${formatCents(diff)} acima do equilíbrio` };
}

/** A frase de "falta definir" quando o E2 não fecha: o nome da chave ou do campo, como o Alfred os chama. */
export const missingText = (missing: readonly string[]): string =>
  missing.length === 0 ? '' : `Falta definir: ${missing.join(', ')}.`;

/** Os números em que a regra se apoiou, com nome e formato legíveis; uma chave nova aparece como veio. */
const FACT_FORMAT: Record<string, { label: string; format: (n: number) => string }> = {
  spendCents: { label: 'Gasto', format: formatCents },
  purchases: { label: 'Compras', format: String },
  cpaCents: { label: 'CPA', format: formatCents },
  limitCents: { label: 'Limite', format: formatCents },
  breakevenCpaCents: { label: 'Equilíbrio', format: formatCents },
  peakCtrBps: { label: 'CTR no pico', format: bpsLabel },
  lastCtrBps: { label: 'CTR agora', format: bpsLabel },
  peakFrequencyMilli: {
    label: 'Frequência no pico',
    format: (n) => (n / 1000).toFixed(1).replace('.', ','),
  },
  lastFrequencyMilli: {
    label: 'Frequência agora',
    format: (n) => (n / 1000).toFixed(1).replace('.', ','),
  },
  divergenceBps: { label: 'Divergência Meta × Shopify', format: bpsLabel },
  limitBps: { label: 'Limite da divergência', format: bpsLabel },
  stockOk: { label: 'Estoque', format: (n) => (n === 1 ? 'com estoque' : 'sem estoque') },
};

export function factEntries(
  facts: Readonly<Record<string, number>>,
): { key: string; label: string; value: string }[] {
  return Object.entries(facts).map(([key, value]) => {
    const known = Object.hasOwn(FACT_FORMAT, key) ? FACT_FORMAT[key] : undefined;
    return {
      key,
      label: known?.label ?? key,
      value: known ? known.format(value) : String(value),
    };
  });
}
