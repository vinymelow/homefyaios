/**
 * Os textos e as regras puras da tela Descoberta (M5a, T-525; ADR-044 §9). Tudo o que vem do lote é dado NÃO CONFIÁVEL (INV-004):
 * a tela só o mostra como texto, e um endereço só vira link se for http(s) de verdade (`safeHttpUrl`).
 */
import type {
  DiscoveryBatch,
  DiscoveryBatchStatus,
  DiscoveryCandidate,
  DiscoveryCandidateStatus,
  DiscoveryEvidence,
} from '@homefy/contracts';
import { ApiError, errorMessage } from './api';

export const BATCH_STATUS_LABEL: Record<DiscoveryBatchStatus, string> = {
  open: 'Aberto',
  closed: 'Fechado',
  failed: 'Falhou',
};

export const TRIGGER_LABEL: Record<DiscoveryBatch['trigger'], string> = {
  weekly: 'semanal',
  manual: 'pedido agora',
};

export const CANDIDATE_STATUS_LABEL: Record<DiscoveryCandidateStatus, string> = {
  recommended: 'Recomendado',
  needs_data: 'Espera um dado',
  dismissed: 'Fora da lista',
};

/** Os grupos da lista, na ordem em que o dono os lê (a mesma da API). */
export const CANDIDATE_GROUPS: readonly { status: DiscoveryCandidateStatus; heading: string }[] = [
  { status: 'recommended', heading: 'Recomendados' },
  { status: 'needs_data', heading: 'Esperam um dado' },
  { status: 'dismissed', heading: 'Fora da lista' },
];

export const CONFIDENCE_LABEL: Record<DiscoveryEvidence['confidence'], string> = {
  low: 'baixa',
  medium: 'média',
  high: 'alta',
};

export const CREATIVE_KIND_LABEL: Record<DiscoveryEvidence['ad']['creativeKind'], string> = {
  image: 'imagem',
  video: 'vídeo',
  unknown: 'desconhecido',
};

/** Os gatilhos de conversão que a análise conhece; uma chave nova aparece como veio. */
const TRIGGER_KEY_LABEL: Record<string, string> = {
  scarcity: 'escassez',
  social_proof: 'prova social',
  guarantee: 'garantia',
  bundle: 'kit/combo',
  discount: 'desconto',
  free_shipping: 'frete grátis',
  urgency_timer: 'cronômetro',
};

export const triggerLabel = (key: string): string =>
  Object.hasOwn(TRIGGER_KEY_LABEL, key) ? (TRIGGER_KEY_LABEL[key] ?? key) : key;

/** O endereço como link seguro: só `http(s)` e sem usuário/senha; qualquer outra coisa (`javascript:`, `data:`, texto) é `null`. */
export function safeHttpUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return url.href;
}

/** Os candidatos de um grupo, na ordem em que a API os entregou. */
export const candidatesOf = (
  candidates: readonly DiscoveryCandidate[],
  status: DiscoveryCandidateStatus,
): DiscoveryCandidate[] => candidates.filter((candidate) => candidate.status === status);

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "7 recomendados de 12 achados (alvo 10)". */
export const batchCountsLine = (batch: DiscoveryBatch): string =>
  `${plural(batch.recommended, 'recomendado', 'recomendados')} de ${plural(batch.found, 'achado', 'achados')} (alvo ${batch.target})`;

export const daysRunningLabel = (days: number): string =>
  days === 0 ? 'menos de 1 dia' : plural(days, 'dia', 'dias');

export const REVIEWS_NOT_COUNTED = 'sim, sem contagem';

/** Reviews na página: "não", "sim (128)" ou "sim, sem contagem". */
export function reviewsLabel(hasReviews: boolean, reviewCount: number | null): string {
  if (!hasReviews) return 'não';
  return reviewCount === null ? REVIEWS_NOT_COUNTED : `sim (${reviewCount})`;
}

export const yesNo = (value: boolean): string => (value ? 'sim' : 'não');

/** Os códigos de problema do pedido de lote (`POST /api/discovery/batch`) em português para o dono. */
export const BATCH_PENDING = 'discovery.batch_pending';
export const DISCOVERY_UNAVAILABLE = 'discovery.unavailable';

export const BATCH_REQUEST_DONE = 'Pedido enviado. O lote abre em instantes.';

export function batchRequestError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === BATCH_PENDING) return 'Já tem um lote na fila. Espere ele começar.';
    if (error.code === DISCOVERY_UNAVAILABLE) return 'A descoberta ainda não está ligada.';
  }
  return errorMessage(error);
}
