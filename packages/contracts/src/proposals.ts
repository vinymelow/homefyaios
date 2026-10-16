/**
 * O alvo e o payload de cada tipo de proposta (IMPLEMENTATION.md §5.4 e §10.1): o contrato entre quem propõe (agentes,
 * motores, o orquestrador) e quem executa (X1 a X5, a partir do M3). Ação sem contrato aqui não vira proposta (INV-005).
 * Fora do índice principal: o Jarvis não precisa destes schemas. Uso: `import { PROPOSAL_CONTRACTS } from '@homefy/contracts/proposals'`.
 */
import { z } from 'zod';
import { VideoProviderId } from './creatives';
import { MicroUsd, ShopifyGid, Uuid, type Risk } from './primitives';

const strict = z.strictObject;

/** Publicar a página (descrição em HTML) de um produto. O HTML a publicar é o do artefato, já sanitizado e auditado. */
export const PublishPageTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
  /** `null` enquanto o produto ainda não existe na Shopify (envio novo). */
  shopifyGid: ShopifyGid('Product').nullable(),
});
export const PublishPagePayload = strict({
  productId: Uuid,
  htmlArtifactId: Uuid,
});

/**
 * Reverter uma publicação (RECONCILIATION G-65, ADR-036 ponto 6). A reversão é uma ação como as outras: nasce de uma proposta do
 * dono (passkey recente), passa pela política e é cumprida pelo executor. O alvo é o produto, que já existe na loja.
 */
export const RevertPageTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
  shopifyGid: ShopifyGid('Product'),
});
export const RevertPagePayload = strict({
  /** A ação (`actions.id`) que se desfaz: a última bem-sucedida do produto. */
  actionId: Uuid,
  /** Segue mesmo que a loja tenha sido editada depois da publicação (a segunda confirmação do Jarvis, INV-006). */
  force: z.boolean(),
});

/**
 * Gerar UM vídeo (M5; ADR-041 ponto 3, G-103). O alvo é o criativo (a linha de `creatives` que o motor gravou a partir do brief
 * auditado); o roteiro, o produto e o provedor de verdade são lidos dele pelo X5, e o payload leva só o que a política precisa
 * conferir ao propor e o X5 repete ao executar: o provedor, a duração e a estimativa em micro-dólares (INV-010).
 */
export const VideoGenerateTarget = strict({
  type: z.literal('creative'),
  creativeId: Uuid,
  productId: Uuid,
});
export const VideoGeneratePayload = strict({
  creativeId: Uuid,
  provider: VideoProviderId,
  lengthSeconds: z.number().int().min(1).max(120),
  estimateUsdMicros: MicroUsd,
});

export const PROPOSAL_CONTRACTS = {
  'shopify.publish_page': {
    target: PublishPageTarget,
    payload: PublishPagePayload,
    /** Risco de partida; a política pode exigir mais, nunca menos. */
    risk: 'low' satisfies z.infer<typeof Risk>,
  },
  /** A descrição de um produto em RASCUNHO na loja (nível de autonomia inicial 2, §10.2): mesmo alvo e mesmo payload. */
  'shopify.update_description': {
    target: PublishPageTarget,
    payload: PublishPagePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
  },
  'shopify.revert_page': {
    target: RevertPageTarget,
    payload: RevertPagePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
  },
  /** Nada vai a público; o risco é o dinheiro, e quem o limita são os três tetos de `limits` (POL-VIDEO-001, POL-LIMITS-001). */
  'video.generate': {
    target: VideoGenerateTarget,
    payload: VideoGeneratePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
  },
} as const;

export type ProposalActionType = keyof typeof PROPOSAL_CONTRACTS;
export const PROPOSAL_ACTION_TYPES = Object.keys(PROPOSAL_CONTRACTS) as ProposalActionType[];

export const isProposalAction = (action: string): action is ProposalActionType =>
  Object.hasOwn(PROPOSAL_CONTRACTS, action);

/** Valida alvo e payload contra o contrato do tipo. Lança `ZodError` se não bater. */
export function parseProposalParts<A extends ProposalActionType>(
  action: A,
  parts: { target: unknown; payload: unknown },
): {
  target: z.infer<(typeof PROPOSAL_CONTRACTS)[A]['target']>;
  payload: z.infer<(typeof PROPOSAL_CONTRACTS)[A]['payload']>;
} {
  const contract = PROPOSAL_CONTRACTS[action];
  return {
    target: (contract.target as z.ZodType).parse(parts.target),
    payload: (contract.payload as z.ZodType).parse(parts.payload),
  } as never;
}
