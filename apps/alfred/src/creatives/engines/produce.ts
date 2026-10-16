/**
 * O motor `creatives.produce` (M5; ADR-041 pontos 2 e 3; RECONCILIATION G-103, G-108, G-121, G-124 a G-127): transforma o brief AUDITADO em vídeos.
 * Roda no `alfred-scheduler`, como `scheduler_rw`, sem modelo e sem credencial, dentro da transação em que o orquestrador cria o passo.
 *
 *   `start`   confere, ANTES de gravar qualquer coisa, que dá para gastar (brief auditado, provedor com licença, duração aceita, os
 *             três tetos do dono definidos e o teto por vídeo cobrindo o custo); depois grava uma linha de `creatives` por par
 *             (conceito, gancho) e por provedor, e uma proposta `video.generate` por linha (origem `system`, G-103). Um conceito de
 *             criador de verdade não é gerado: a linha nasce e é cancelada, com o motivo, para a matriz mostrar o que ficou de fora;
 *   `settle`  a cada avanço, passa as linhas cuja proposta foi negada ou nunca será executada ao estado certo (`denied`,
 *             `cancelled`) e diz se a produção terminou: nenhuma linha em andamento. Se nada saiu, o passo FALHA com o motivo, em vez
 *             de entregar uma revisão vazia;
 *   `cancel`  o dono cancelou a rodada: o que ainda não custou nada deixa de acontecer. Um vídeo que o provedor já aceitou termina.
 *
 * Uma linha `denied` não volta (a máquina de estados do banco não tem essa aresta): por isso o `start` recusa de saída o que a política
 * negaria sempre (tetos indefinidos, provedor sem licença), e o dono repete o passo depois de resolver, sem gastar o A6 de novo.
 */
import { uuidv7, microUsd, microUsdToCents } from '@homefy/core';
import {
  CreativeBrief,
  creativePairs,
  scriptOf,
  type CreativeConcept,
  type CreativeHook,
} from '@homefy/contracts/agents';
import { GENERATED_PRODUCTION_MODES, type VideoProviderId } from '@homefy/contracts';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import { estimateVideoCost, secondsFit } from '../../connectors/video/pricing';
import { emit } from '../../ledger/emit';
import {
  EngineRefusal,
  type EngineContext,
  type EngineSettled,
  type StepEngine,
} from '../../orchestrator/engines';
import { insertSystemProposal } from '../../orchestrator/proposal-store';
import type { CreativesConfig } from '../config';
import { creativeName } from '../naming';
import {
  capsMissingMessage,
  missingVideoCaps,
  providerLicenseProblem,
  readVideoCaps,
} from '../preflight';
import type { VideoProviderCatalog } from '../video-providers';

export interface ProduceEngineOptions {
  providers: VideoProviderCatalog;
  config: CreativesConfig;
}

/** Os estados em que uma linha ainda anda sozinha: a produção só termina quando nenhuma está aqui. */
export const OPEN_STATUSES = [
  'planned',
  'requested',
  'generating',
  'generated',
  'checked',
] as const;

const usd = (micros: number): string => `US$ ${(micros / 1_000_000).toFixed(2).replace('.', ',')}`;

interface Pair {
  concept: CreativeConcept;
  hook: CreativeHook;
}

async function auditedBrief(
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

export function createProduceEngine(options: ProduceEngineOptions): StepEngine {
  const { providers: catalog, config } = options;

  /** O que a política negaria sempre: dizê-lo agora custa nada, e a linha que a política nega não volta. */
  async function assertCanSpend(
    ctx: EngineContext,
    brief: CreativeBrief,
    wanted: readonly VideoProviderId[],
  ): Promise<void> {
    const missing = await missingVideoCaps(ctx.tx);
    if (missing.length > 0) throw new EngineRefusal(capsMissingMessage(missing));
    const perVideoCents = (await readVideoCaps(ctx.tx)).get('ai.video_max_cents') as number;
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

  async function insertCreative(
    ctx: EngineContext,
    args: {
      productId: string;
      productTitle: string;
      briefArtifactId: string;
      pair: Pair;
      provider: VideoProviderId;
      variant: number;
    },
  ): Promise<{ id: string; status: string; fresh: boolean }> {
    const { tx, run } = ctx;
    const { concept, hook } = args.pair;
    const round = run.context.creative;
    if (!round) throw new EngineRefusal('Esta execução não é uma rodada de criativos.');
    const script = scriptOf(concept, hook);
    const estimate = estimateVideoCost(catalog.get(args.provider), concept.video_brief.length_s);
    const id = uuidv7();
    const name = creativeName({
      productTitle: args.productTitle,
      productId: args.productId,
      conceptId: concept.concept_id,
      hookId: hook.id,
      variant: args.variant,
    });
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO creatives
         (id, product_id, run_id, brief_artifact_id, sprint_id, concept_id, hook_id, variant, name,
          angle, format, persona, setting, proof_type, production_mode, ai_generated, ai_disclosure,
          script, provider, estimate_usd_micros, client_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, $19, $20, $21)
       ON CONFLICT (product_id, concept_id, hook_id, variant) DO NOTHING
       RETURNING id`,
      [
        id,
        args.productId,
        run.id,
        args.briefArtifactId,
        round.sprintId,
        concept.concept_id,
        hook.id,
        args.variant,
        name,
        concept.angle,
        concept.format,
        concept.persona,
        concept.setting,
        concept.proof_type,
        concept.production_mode,
        concept.production_mode !== 'REAL_UGC',
        concept.ai_disclosure,
        JSON.stringify(script),
        args.provider,
        estimate.usdMicros,
        `hfy-${id}`,
      ],
    );
    if (inserted.rows[0]) {
      await emit(tx, {
        type: 'creative.planned',
        subject: { type: 'creative', id },
        actor: 'system',
        payload: {
          name,
          conceptId: concept.concept_id,
          hookId: hook.id,
          provider: args.provider,
          estimateUsdMicros: estimate.usdMicros,
        },
        correlationId: run.correlationId,
        causationId: ctx.cause ?? null,
        idempotencyKey: `creative-planned:${id}`,
      });
      return { id, status: 'planned', fresh: true };
    }
    // O passo foi repetido (o dono mandou): a linha da tentativa anterior continua a mesma e anda de onde parou.
    const existing = await tx.query<{ id: string; status: string }>(
      `SELECT id, status FROM creatives WHERE product_id = $1 AND concept_id = $2 AND hook_id = $3 AND variant = $4`,
      [args.productId, concept.concept_id, hook.id, args.variant],
    );
    const row = existing.rows[0];
    if (!row) throw new EngineRefusal('Não consegui gravar o vídeo no banco.');
    return { id: row.id, status: row.status, fresh: false };
  }

  async function request(
    ctx: EngineContext,
    args: {
      creativeId: string;
      productId: string;
      provider: VideoProviderId;
      lengthSeconds: number;
      estimateUsdMicros: number;
      name: string;
    },
  ): Promise<void> {
    const proposalId = uuidv7();
    const parts = parseProposalParts('video.generate', {
      target: { type: 'creative', creativeId: args.creativeId, productId: args.productId },
      payload: {
        creativeId: args.creativeId,
        provider: args.provider,
        lengthSeconds: args.lengthSeconds,
        estimateUsdMicros: args.estimateUsdMicros,
      },
    });
    await insertSystemProposal(ctx.tx, {
      id: proposalId,
      runId: ctx.run.id,
      actionType: 'video.generate',
      target: parts.target,
      payload: parts.payload,
      rationale: `Gerar o vídeo ${args.name} (${args.lengthSeconds} s no ${args.provider}, cerca de ${usd(args.estimateUsdMicros)}). O roteiro já passou pelo Auditor.`,
      risk: PROPOSAL_CONTRACTS['video.generate'].risk,
      moneyAtRiskCents: microUsdToCents(microUsd(args.estimateUsdMicros), 'ceil'),
      ttlSeconds: config.video.proposal_ttl_hours * 3_600,
      correlationId: ctx.run.correlationId,
      causationId: ctx.cause ?? null,
    });
    await ctx.tx.query(
      `UPDATE creatives SET status = 'requested', proposal_id = $2 WHERE id = $1 AND status = 'planned'`,
      [args.creativeId, proposalId],
    );
  }

  /** Um conceito de criador de verdade não é gerado (G-127): a linha fica na matriz, cancelada, com o porquê. */
  async function cancelRealCreator(ctx: EngineContext, creativeId: string): Promise<void> {
    const message =
      'Este conceito pede um criador de verdade: o Alfred não gera esse vídeo. O roteiro fica no brief para você mandar ao criador.';
    await ctx.tx.query(
      `UPDATE creatives SET status = 'cancelled', failure_code = 'needs_real_creator', failure_message = $2
        WHERE id = $1 AND status = 'planned'`,
      [creativeId, message],
    );
    await emit(ctx.tx, {
      type: 'creative.failed',
      subject: { type: 'creative', id: creativeId },
      actor: 'system',
      payload: { code: 'needs_real_creator', message },
      correlationId: ctx.run.correlationId,
      causationId: ctx.cause ?? null,
      idempotencyKey: `creative-failed:${creativeId}:needs_real_creator`,
    });
  }

  return {
    id: 'creatives.produce',
    waitsFor: 'system',

    async start(ctx) {
      const round = ctx.run.context.creative;
      if (!round) throw new EngineRefusal('Esta execução não é uma rodada de criativos.');
      const { artifactId, brief } = await auditedBrief(ctx);
      await assertCanSpend(ctx, brief, round.providers);

      const product = await ctx.tx.query<{ title: string }>(
        'SELECT title FROM products WHERE id = $1',
        [ctx.run.subjectId],
      );
      const productTitle = product.rows[0]?.title ?? '';

      for (const pair of creativePairs(brief)) {
        // Um provedor a mais (bake-off) é outra tomada do MESMO roteiro: `v1`, `v2`.
        for (const [index, provider] of round.providers.entries()) {
          const row = await insertCreative(ctx, {
            productId: ctx.run.subjectId,
            productTitle,
            briefArtifactId: artifactId,
            pair,
            provider,
            variant: index + 1,
          });
          if (row.status !== 'planned') continue;
          if (pair.concept.production_mode === 'REAL_UGC') {
            await cancelRealCreator(ctx, row.id);
            continue;
          }
          const length = pair.concept.video_brief.length_s;
          const estimate = estimateVideoCost(catalog.get(provider), length).usdMicros;
          await request(ctx, {
            creativeId: row.id,
            productId: ctx.run.subjectId,
            provider,
            lengthSeconds: length,
            estimateUsdMicros: estimate,
            name: creativeName({
              productTitle,
              productId: ctx.run.subjectId,
              conceptId: pair.concept.concept_id,
              hookId: pair.hook.id,
              variant: index + 1,
            }),
          });
        }
      }
    },

    async settle(ctx): Promise<EngineSettled> {
      const { tx, run } = ctx;
      // A proposta de um vídeo que ainda não saiu pode ter sido negada, rejeitada ou vencido: a linha acompanha.
      const pending = await tx.query<{
        id: string;
        proposal_id: string;
        proposal_status: string;
      }>(
        `SELECT c.id, c.proposal_id, p.status AS proposal_status
           FROM creatives c JOIN proposals p ON p.id = c.proposal_id
          WHERE c.run_id = $1 AND c.status = 'requested' AND p.status IN ('denied', 'rejected', 'expired')`,
        [run.id],
      );
      for (const row of pending.rows) {
        if (row.proposal_status === 'denied') {
          const decided = await tx.query<{ rule_ids: string[]; reason: string }>(
            `SELECT rule_ids, reason FROM policy_decisions
              WHERE proposal_id = $1 ORDER BY evaluated_at DESC, id DESC LIMIT 1`,
            [row.proposal_id],
          );
          const latest = decided.rows[0];
          const rules = latest?.rule_ids.join(', ');
          const message = [
            latest?.reason ?? 'A política negou este vídeo.',
            rules ? `Regras: ${rules}.` : '',
          ]
            .filter(Boolean)
            .join(' ')
            .slice(0, 500);
          await tx.query(
            `UPDATE creatives SET status = 'denied', failure_message = $2 WHERE id = $1 AND status = 'requested'`,
            [row.id, message],
          );
        } else {
          const message =
            row.proposal_status === 'rejected'
              ? 'Você rejeitou o pedido deste vídeo: nada foi gerado.'
              : 'O pedido deste vídeo venceu sem ser executado: nada foi gerado.';
          await tx.query(
            `UPDATE creatives SET status = 'cancelled', failure_message = $2 WHERE id = $1 AND status = 'requested'`,
            [row.id, message],
          );
        }
      }

      const { rows } = await tx.query<{ status: string; n: number }>(
        `SELECT status, count(*)::int AS n FROM creatives WHERE run_id = $1 GROUP BY status`,
        [run.id],
      );
      const count = new Map(rows.map((r) => [r.status, r.n]));
      const total = rows.reduce((sum, r) => sum + r.n, 0);
      const open = OPEN_STATUSES.reduce((sum, s) => sum + (count.get(s) ?? 0), 0);
      if (total === 0)
        return { state: 'failed', message: 'Nenhum vídeo foi planejado nesta rodada.' };
      if (open > 0) return { state: 'waiting' };

      const lost =
        (count.get('failed') ?? 0) + (count.get('denied') ?? 0) + (count.get('cancelled') ?? 0);
      const made = total - lost;
      if (made === 0) return { state: 'failed', message: await whyNothing(tx, run.id, total) };
      const rejected = count.get('rejected') ?? 0;
      const parts = [`${made} de ${total} vídeos foram gerados`];
      if (rejected > 0) parts.push(`${rejected} reprovados nas checagens ou pelo Auditor`);
      if (lost > 0) parts.push(`${lost} não saíram (o motivo de cada um está na matriz)`);
      return { state: 'done', outcome: { message: `${parts.join('; ')}.` } };
    },

    async cancel(ctx) {
      const { tx, run } = ctx;
      const message = 'Você cancelou a rodada antes de este vídeo ser gerado: nada foi gasto.';
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE creatives SET status = 'cancelled', failure_code = 'run_cancelled', failure_message = $2
          WHERE run_id = $1 AND status IN ('planned', 'requested') RETURNING id`,
        [run.id, message],
      );
      for (const row of rows) {
        await emit(tx, {
          type: 'creative.failed',
          subject: { type: 'creative', id: row.id },
          actor: 'system',
          payload: { code: 'run_cancelled', message },
          correlationId: run.correlationId,
          causationId: ctx.cause ?? null,
          idempotencyKey: `creative-failed:${row.id}:run_cancelled`,
        });
      }
    },
  };
}

/** Por que nenhum vídeo saiu, em português: o motivo mais comum entre as linhas. */
async function whyNothing(tx: Queryable, runId: string, total: number): Promise<string> {
  const { rows } = await tx.query<{ status: string; failure_message: string | null; n: number }>(
    `SELECT status, failure_message, count(*)::int AS n FROM creatives WHERE run_id = $1
      GROUP BY status, failure_message ORDER BY count(*) DESC, status LIMIT 1`,
    [runId],
  );
  const top = rows[0];
  const reason = top?.failure_message ? ` Motivo mais comum: ${top.failure_message}` : '';
  return `Nenhum dos ${total} vídeos foi gerado.${reason}`;
}
