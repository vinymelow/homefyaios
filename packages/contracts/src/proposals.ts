/**
 * O alvo e o payload de cada tipo de proposta (IMPLEMENTATION.md §5.4 e §10.1): o contrato entre quem propõe (agentes,
 * motores, o orquestrador) e quem executa (X1 a X5, a partir do M3). Ação sem contrato aqui não vira proposta (INV-005).
 * Fora do índice principal: o Jarvis não precisa destes schemas. Uso: `import { PROPOSAL_CONTRACTS } from '@homefy/contracts/proposals'`.
 */
import { z } from 'zod';
import { ShopifyGid, Uuid, type Risk } from './primitives';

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

export const PROPOSAL_CONTRACTS = {
  'shopify.publish_page': {
    target: PublishPageTarget,
    payload: PublishPagePayload,
    /** Risco de partida; a política pode exigir mais, nunca menos. */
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
