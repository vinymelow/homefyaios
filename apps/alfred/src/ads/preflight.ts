/**
 * As conferências de ANTES de um plano de teste de anúncios (M6; ADR-047 pontos 6 e 9; INV-011): o que a rota do pedido
 * (`POST /api/products/:id/ads/plan`), o orquestrador (ao abrir a execução) e o motor `ads.propose_test` (ao abrir a proposta) precisam saber,
 * escrito UMA vez para as três respostas nunca divergirem. Só leem, e dizem em português o que falta: recusar aqui custa nada.
 */
import type { ProductStage } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { readProductEnvelope, type EnvelopeOk } from './envelope';

/** O playbook do fluxo do plano (um arquivo em `knowledge/playbooks`). */
export const ADS_PLAYBOOK_ID = 'PLB-ADS-001';

/** Só um produto com criativos aprovados recebe plano: é onde a revisão de criativos termina quando há vídeo bastante (G-108). */
export const ADS_PLAN_START_STAGES: readonly ProductStage[] = ['AD_TEST_READY'];

/** Já há um plano de anúncios andando (ou parado à espera do dono) para o produto? */
export async function hasActiveAdsRun(db: Queryable, productId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM workflow_runs
      WHERE playbook_id = $1 AND subject_type = 'product' AND subject_id = $2
        AND state IN ('running', 'waiting', 'blocked')`,
    [ADS_PLAYBOOK_ID, productId],
  );
  return rows.length > 0;
}

export type AdsPlanReadiness =
  { ready: true; envelope: EnvelopeOk } | { ready: false; message: string };

/**
 * O produto pode receber um plano AGORA? Margem e tetos do dono fechados (o envelope do E2) e ao menos um criativo aprovado pelo Auditor
 * com o arquivo guardado. Sem isso o A7 não escreve nada: planejar com número inventado custaria o teste inteiro.
 */
export async function adsPlanReadiness(
  db: Queryable,
  productId: string,
  today: string,
): Promise<AdsPlanReadiness> {
  const envelope = await readProductEnvelope(db, productId, { today });
  if (envelope.status === 'missing') {
    return {
      ready: false,
      message: `Faltam dados para o teste: ${envelope.missing.join(', ')}. Defina no Painel (Regras e métricas) e peça de novo.`,
    };
  }
  if (envelope.status === 'no_margin') {
    return {
      ready: false,
      message: 'A margem deste produto é zero ou negativa: nenhum teste de anúncio se paga.',
    };
  }
  const { rows } = await db.query<{ approved: string }>(
    `SELECT count(*)::text AS approved FROM creatives
      WHERE product_id = $1 AND status = 'approved' AND audit_verdict = 'PASS' AND media_uri IS NOT NULL`,
    [productId],
  );
  if (Number(rows[0]?.approved ?? 0) === 0) {
    return { ready: false, message: 'Este produto ainda não tem criativo aprovado para anunciar.' };
  }
  return { ready: true, envelope: envelope.envelope };
}
