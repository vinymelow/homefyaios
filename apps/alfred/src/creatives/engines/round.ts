/**
 * O que o motor da rodada (`creatives.approve_round`, ADR-043) e o da produção (`creatives.produce`, ADR-041) precisam saber sobre uma
 * rodada, escrito UMA vez: o brief auditado de onde ambos partem, o que a política negaria sempre (dizê-lo antes de perguntar ao dono
 * custa nada), o pior caso de custo da rodada e a prova de que o dono aprovou a rodada DESTE brief. Só lê o banco.
 */
import { microUsd, microUsdToCents } from '@homefy/core';
import {
  CreativeBrief,
  creativePairs,
  type CreativeConcept,
  type CreativeHook,
} from '@homefy/contracts/agents';
import { GENERATED_PRODUCTION_MODES, type VideoProviderId } from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { estimateVideoCost, secondsFit } from '../../connectors/video/pricing';
import { EngineRefusal, type EngineContext } from '../../orchestrator/engines';
import {
  capsMissingMessage,
  missingVideoCaps,
  providerLicenseProblem,
  readVideoCaps,
} from '../preflight';
import type { VideoProviderCatalog } from '../video-providers';

/** O tipo de ação da porta 4 (D-10): o cartão da rodada. */
export const ACTION_APPROVE_ROUND = 'creatives.approve_round';

/** Dólares em "US$ 1,26" a partir de micro-dólares (só para frases; a conta é sempre em inteiros, INV-010). */
export const usd = (micros: number): string =>
  `US$ ${(micros / 1_000_000).toFixed(2).replace('.', ',')}`;

export interface Pair {
  concept: CreativeConcept;
  hook: CreativeHook;
}

/** O brief que a execução produz, já auditado (senão o motor recusa: nenhum vídeo é pago antes do Auditor). */
export async function auditedBrief(
  ctx: EngineContext,
): Promise<{ artifactId: string; brief: CreativeBrief }> {
  const ref = ctx.inputs.find((i) => i.kind === 'creative_brief');
  if (!ref) throw new EngineRefusal('Não há brief de criativos para produzir.');
  const { rows } = await ctx.tx.query<{ status: string; content: unknown }>(
    `SELECT status, content FROM artifacts WHERE id = $1 AND kind = 'creative_brief'
        AND product_id = (SELECT subject_id::uuid FROM workflow_runs WHERE id = $2)`,
    [ref.artifactId, ctx.run.id],
  );
  const row = rows[0];
  if (!row) throw new EngineRefusal('O brief de criativos desta execução não existe mais.');
  if (row.status !== 'audited') {
    throw new EngineRefusal(
      'O brief de criativos ainda não foi aprovado pelo Auditor: nenhum vídeo é pago antes disso.',
    );
  }
  const parsed = CreativeBrief.safeParse(row.content);
  if (!parsed.success) throw new EngineRefusal('O brief guardado não bate com o contrato.');
  return { artifactId: ref.artifactId, brief: parsed.data };
}

/** O que a política negaria sempre: dizê-lo agora custa nada, e a linha que a política nega não volta. */
export async function assertCanSpend(
  tx: Queryable,
  catalog: VideoProviderCatalog,
  brief: CreativeBrief,
  wanted: readonly VideoProviderId[],
): Promise<void> {
  const missing = await missingVideoCaps(tx);
  if (missing.length > 0) throw new EngineRefusal(capsMissingMessage(missing));
  const perVideoCents = (await readVideoCaps(tx)).get('ai.video_max_cents') as number;
  for (const id of wanted) {
    const provider = catalog.get(id);
    const license = providerLicenseProblem(catalog, id);
    if (license) throw new EngineRefusal(license);
    for (const concept of brief.concepts) {
      if (!GENERATED_PRODUCTION_MODES.includes(concept.production_mode)) continue;
      const seconds = concept.video_brief.length_s;
      if (!secondsFit(provider, seconds)) {
        throw new EngineRefusal(
          `O provedor ${id} não gera vídeo de ${seconds} s (${concept.concept_id}): peça uma nova rodada com a duração que ele aceita.`,
        );
      }
      const estimate = estimateVideoCost(provider, seconds).usdMicros;
      const cents = microUsdToCents(microUsd(estimate), 'ceil');
      if (cents > perVideoCents) {
        throw new EngineRefusal(
          `Um vídeo de ${seconds} s no ${id} custa cerca de ${usd(estimate)} e o seu teto por vídeo é ${usd(perVideoCents * 10_000)}: ajuste o teto ou a duração.`,
        );
      }
    }
  }
}

export interface RoundCost {
  /** Os vídeos que a rodada gera: um por (conceito, gancho) e por provedor, sem os conceitos de criador de verdade (G-127). */
  videos: number;
  /** Os segundos de vídeo da rodada inteira. */
  totalSeconds: number;
  /** O pior caso: todos os vídeos saem e custam a estimativa do provedor. Inteiro (INV-010). */
  worstCaseUsdMicros: number;
  /** O mesmo valor em centavos, arredondado PARA CIMA. */
  worstCaseCents: number;
}

/** O custo da rodada no pior caso, com o preço do provedor (a mesma conta do diálogo "Pedir criativos", G-139). */
export function roundCost(
  catalog: VideoProviderCatalog,
  brief: CreativeBrief,
  providers: readonly VideoProviderId[],
): RoundCost {
  let videos = 0;
  let totalSeconds = 0;
  let worst = 0;
  for (const { concept } of creativePairs(brief)) {
    if (!GENERATED_PRODUCTION_MODES.includes(concept.production_mode)) continue;
    const seconds = concept.video_brief.length_s;
    for (const id of providers) {
      videos += 1;
      totalSeconds += seconds;
      worst += estimateVideoCost(catalog.get(id), seconds).usdMicros;
    }
  }
  return {
    videos,
    totalSeconds,
    worstCaseUsdMicros: worst,
    worstCaseCents: microUsdToCents(microUsd(worst), 'ceil'),
  };
}

/** O dono aprovou a rodada DESTA execução para ESTE brief? A aprovação não passa de um brief para outro (ADR-043 ponto 4). */
export async function roundApprovedFor(
  tx: Queryable,
  runId: string,
  briefArtifactId: string,
): Promise<boolean> {
  // `allowed` é a liberação automática dentro dos tetos (T-1209, ADR-055 §1); `approved`, a aprovação do dono fora deles. As duas liberam a produção.
  const { rows } = await tx.query(
    `SELECT 1 FROM proposals
      WHERE run_id = $1 AND action_type = $2 AND status IN ('allowed', 'approved', 'executing', 'executed')
        AND payload ->> 'briefArtifactId' = $3
      LIMIT 1`,
    [runId, ACTION_APPROVE_ROUND, briefArtifactId],
  );
  return rows.length > 0;
}
