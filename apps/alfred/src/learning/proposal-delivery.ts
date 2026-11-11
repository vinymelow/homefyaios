/**
 * A entrega de agente por trás de um cartão (M11; ADR-049 §1 e §2): o que o dono aprovou ao aprovar a proposta, ou o que ele reporta ao
 * escrever `FALHA <cartão> …`. Lê só o payload validado pelo contrato de cada ação (`@homefy/contracts/proposals`); ação sem entrega de agente
 * (pausar um anúncio, reverter uma página, o próprio cartão da lição) não tem.
 */
import type { FeedbackTargetKind } from '@homefy/contracts/learning';
import {
  ApproveAssetsPayload,
  ApproveCompetitorsPayload,
  ApproveRoundPayload,
  CreatePausedPayload,
  ImageGeneratePayload,
  PublishPagePayload,
  VideoGeneratePayload,
} from '@homefy/contracts/proposals';

export interface DeliveryRef {
  kind: FeedbackTargetKind;
  id: string;
}

/**
 * As entregas de uma proposta. `selection` (o que o dono marcou, 1..N) restringe os ativos aprovados da página; ao reportar, vale a cópia que
 * os originou (o roteiro visual é do A3).
 */
export function deliveriesOfProposal(
  actionType: string,
  payload: unknown,
  selection: readonly number[] | null = null,
): DeliveryRef[] {
  switch (actionType) {
    // ADR-059: o rascunho (`shopify.create_draft_product`) leva a mesma página; a entrega que o dono ajusta é o HTML dela.
    case 'shopify.publish_page':
    case 'shopify.update_description':
    case 'shopify.create_draft_product': {
      const p = PublishPagePayload.safeParse(payload);
      return p.success ? [{ kind: 'artifact', id: p.data.htmlArtifactId }] : [];
    }
    case 'creatives.approve_round': {
      const p = ApproveRoundPayload.safeParse(payload);
      return p.success ? [{ kind: 'artifact', id: p.data.briefArtifactId }] : [];
    }
    case 'research.approve_competitors': {
      const p = ApproveCompetitorsPayload.safeParse(payload);
      return p.success ? [{ kind: 'artifact', id: p.data.candidatesArtifactId }] : [];
    }
    case 'page.approve_assets': {
      const p = ApproveAssetsPayload.safeParse(payload);
      if (!p.success) return [];
      const chosen = selection
        ? p.data.assetIds.filter((_id, i) => selection.includes(i + 1))
        : p.data.assetIds;
      return [
        { kind: 'artifact', id: p.data.copyArtifactId },
        ...chosen.map((id) => ({ kind: 'page_asset' as const, id })),
      ];
    }
    case 'ads.create_paused': {
      const p = CreatePausedPayload.safeParse(payload);
      return p.success ? [{ kind: 'artifact', id: p.data.planArtifactId }] : [];
    }
    case 'video.generate': {
      const p = VideoGeneratePayload.safeParse(payload);
      return p.success ? [{ kind: 'creative', id: p.data.creativeId }] : [];
    }
    case 'image.generate': {
      const p = ImageGeneratePayload.safeParse(payload);
      return p.success ? [{ kind: 'page_asset', id: p.data.assetId }] : [];
    }
    default:
      return [];
  }
}
