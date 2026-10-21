/**
 * Os fatos de `video.generate` (M5; IMPLEMENTATION.md §10.6, ADR-041 pontos 3 e 4, RECONCILIATION G-112, G-115, G-116). O motor
 * de políticas os pede quando a proposta chega e de novo quando o dono aprova; o X5 os pede uma terceira vez, no instante da
 * execução, sob a trava `x5:budget` (INV-002). Regra de ouro (INV-011): fato que não se consegue provar fica AUSENTE, e a
 * condição que depende dele não vale.
 *
 * Os dois fatos de gasto contam o que já aconteceu E o que está em voo:
 *  - o que já aconteceu é o `cost_ledger` (o dia do dono, ou o produto inteiro);
 *  - "em voo" são os criativos `requested` com a proposta já liberada (ou em execução) e os `generating`, que ainda NÃO têm custo no
 *    livro. Sem isto, dois vídeos propostos juntos passariam, cada um, pelo teto que juntos estouram. No instante da execução cada
 *    vídeo conta as reservas que vieram antes da dele (a "vez" na fila) e os que já estão em geração, nunca as que vieram depois.
 * Mais a estimativa desta proposta, sempre em micro-dólar inteiro; o diário só vira centavo no fim, arredondado PARA CIMA (INV-010).
 */
import { AuditVerdict, BLOCKING_CHECKS } from '@homefy/contracts/agents';
import {
  AI_DISCLOSURE_MODES,
  microsToCentsCeil,
  type ProductionMode,
  type VideoProviderId,
} from '@homefy/contracts';
import { VideoGeneratePayload } from '@homefy/contracts/proposals';
import { DEFAULT_OPERATOR_TZ, dayBoundsUtc, localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import { secondsFit } from '../connectors/video/pricing';
import { assetFlight } from './asset-flight';
import type { FactsDeps, StoredProposal } from './facts';

interface CreativeRow {
  product_id: string;
  production_mode: ProductionMode;
  ai_disclosure: boolean;
  provider: VideoProviderId;
  estimate_usd_micros: string;
  brief_artifact_id: string;
  length_s: number | null;
}

const isBlocking = (issue: AuditVerdict['issues'][number]): boolean =>
  issue.severity === 'block' || BLOCKING_CHECKS.includes(issue.check);

/** O veredicto que o Auditor registrou para ESTE brief (a tarefa A5 mais recente com este alvo), ou `null`. */
export async function storedBriefVerdict(
  db: Queryable,
  briefArtifactId: string,
): Promise<AuditVerdict | null> {
  const { rows } = await db.query<{ output: unknown }>(
    `SELECT output FROM agent_tasks
      WHERE agent = 'A5' AND status = 'succeeded' AND output -> 'target' ->> 'ref' = $1
      ORDER BY finished_at DESC LIMIT 1`,
    [briefArtifactId],
  );
  const parsed = AuditVerdict.safeParse(rows[0]?.output);
  return parsed.success ? parsed.data : null;
}

/** O Auditor aprovou os roteiros DESTE brief (PASS e nenhum problema que bloqueie)? Brief sem veredicto não passou (INV-011). */
export async function briefAuditPassed(db: Queryable, briefArtifactId: string): Promise<boolean> {
  const verdict = await storedBriefVerdict(db, briefArtifactId);
  return verdict !== null && verdict.verdict === 'PASS' && !verdict.issues.some(isBlocking);
}

/** O tipo de ação do vídeo (§10.6): o X5 a cumpre e o motor de políticas a decide. */
export const ACTION_VIDEO = 'video.generate';

/**
 * A trava consultiva do gasto de vídeo: quem DECIDE um vídeo (o motor de políticas, ao propor e ao aprovar) e quem o PASSA a "gerando" (o
 * X5, ao executar) a tomam, na mesma transação em que leem a conta. Sem ela, quinze propostas avaliadas ao mesmo tempo veriam o mesmo
 * saldo e passariam todas por um teto que cabe cinco (T-507).
 */
export const VIDEO_BUDGET_LOCK = 'x5:budget';

export async function lockVideoBudget(tx: Queryable): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [VIDEO_BUDGET_LOCK]);
}

const toNumber = (text: string | null | undefined): number => Number(text ?? '0');

export async function videoFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = VideoGeneratePayload.safeParse(proposal.payload);
  if (!payload.success) return facts; // sem alvo legível, nenhuma condição vale
  const { creativeId, provider, lengthSeconds, estimateUsdMicros } = payload.data;
  if (proposal.target.creativeId !== creativeId) return facts;

  const { rows } = await db.query<CreativeRow>(
    `SELECT product_id, production_mode, ai_disclosure, provider, estimate_usd_micros::text AS estimate_usd_micros,
            brief_artifact_id, (script -> 'video_brief' ->> 'length_s')::int AS length_s
       FROM creatives WHERE id = $1`,
    [creativeId],
  );
  const row = rows[0];
  // O criativo não existe, ou é de outro produto que não o do alvo da proposta: nada do que ele diz vale.
  if (!row || proposal.target.productId !== row.product_id) return facts;

  // Divulgação de IA (G-116): pessoa, voz ou cena gerada por IA exige `ai_disclosure: true`.
  facts['creative.ai_disclosure_ok'] =
    !AI_DISCLOSURE_MODES.includes(row.production_mode) || row.ai_disclosure;

  // O provedor (G-112): o do pedido é o do criativo, existe, tem licença de uso comercial e aceita esta duração (que é a do roteiro).
  if (deps.videoProviders) {
    const config = deps.videoProviders.get(provider);
    facts['creative.provider_ok'] =
      provider === row.provider &&
      config.commercial_use_ok &&
      lengthSeconds === row.length_s &&
      secondsFit(config, lengthSeconds);
  }

  // O Auditor aprovou o roteiro (o brief auditado) antes de qualquer gasto.
  facts['creative.audit_passed'] = await briefAuditPassed(db, row.brief_artifact_id);

  // --- O gasto: o livro, mais o que está em voo, mais esta proposta -----------------------------------------------------
  const tz = deps.ownerTimeZone ?? DEFAULT_OPERATOR_TZ;
  const { start, end } = dayBoundsUtc(localDate(deps.now, tz), tz);
  // Em sequência: `db` pode ser a conexão de uma transação, que não aceita consultas simultâneas.
  const today = await db.query<{ micros: string }>(
    `SELECT COALESCE(sum(cost_usd_micros), 0)::text AS micros FROM cost_ledger WHERE ts >= $1 AND ts < $2`,
    [start, end],
  );
  const product = await db.query<{ micros: string }>(
    `SELECT COALESCE(sum(cost_usd_micros), 0)::text AS micros FROM cost_ledger WHERE product_id = $1`,
    [row.product_id],
  );
  // A "vez" desta proposta: o instante em que ela foi liberada (a decisão ALLOW do pedido, ou a aprovação do dono). Quem ainda não
  // foi liberada (a primeira avaliação do motor) não tem vez e vê TODAS as reservas; no instante da execução, vê só as que vieram
  // ANTES dela (e os vídeos já em geração, que são gasto de verdade). Assim, se a margem do dia encolheu no meio do lote, é o
  // fim da fila que não passa, não a fila inteira.
  const turn = await db.query<{ at: Date | null }>(
    `SELECT COALESCE(
              (SELECT decided_at FROM approvals WHERE proposal_id = $1 AND decision = 'approve'),
              (SELECT evaluated_at FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request' AND decision = 'ALLOW')
            ) AS at`,
    [proposal.id],
  );
  const flight = await db.query<{ all_micros: string; product_micros: string }>(
    `SELECT COALESCE(sum(c.estimate_usd_micros), 0)::text AS all_micros,
            COALESCE(sum(c.estimate_usd_micros) FILTER (WHERE c.product_id = $2), 0)::text AS product_micros
       FROM creatives c
       LEFT JOIN proposals p ON p.id = c.proposal_id
      CROSS JOIN LATERAL (
              SELECT COALESCE(
                       (SELECT decided_at FROM approvals WHERE proposal_id = c.proposal_id AND decision = 'approve'),
                       (SELECT evaluated_at FROM policy_decisions WHERE proposal_id = c.proposal_id AND moment = 'request')
                     ) AS at
            ) reserved
      WHERE c.id <> $1
        AND NOT EXISTS (SELECT 1 FROM cost_ledger l WHERE l.ref_type = 'creative' AND l.ref_id = c.id::text)
        AND (
          c.status = 'generating'
          OR (c.status = 'requested' AND p.status IN ('allowed', 'approved', 'executing')
              AND ($3::timestamptz IS NULL OR (reserved.at, c.proposal_id) < ($3::timestamptz, $4::uuid)))
        )`,
    [creativeId, row.product_id, turn.rows[0]?.at ?? null, proposal.id],
  );
  // As imagens da página em voo também são gasto de IA do dia e do produto: o teto geral é um só (G-163).
  const assets = await assetFlight(db, {
    excludeAssetId: null,
    productId: row.product_id,
    turnAt: null,
    proposalId: proposal.id,
  });
  // O maior entre o que a proposta diz e o que o criativo guarda: a conta nunca fica abaixo do custo (INV-010).
  const own = Math.max(estimateUsdMicros, toNumber(row.estimate_usd_micros));
  facts['account.ai_spend_after_cents'] = microsToCentsCeil(
    toNumber(today.rows[0]?.micros) + toNumber(flight.rows[0]?.all_micros) + assets.allMicros + own,
  );
  facts['product.ai_cost_after_micros'] =
    toNumber(product.rows[0]?.micros) +
    toNumber(flight.rows[0]?.product_micros) +
    assets.productMicros +
    own;
  return facts;
}
