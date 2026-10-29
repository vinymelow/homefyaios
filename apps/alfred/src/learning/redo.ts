/**
 * "Reportar falha" → a entrega volta ao agente dono (M11; ADR-049 §1; ROADMAP T-1105). Aqui se PEDE a versão seguinte, pelo mesmo caminho que o
 * dono já usa para pedir aquela entrega (o mesmo pedido de rascunho, de rodada, de plano ou o reenvio do produto), na transação da queixa. A
 * queixa entra na tarefa seguinte do agente sozinha: o runtime dos agentes junta à entrada toda queixa ainda não atendida da mesma linha
 * (`agents/task-input.ts`, `ownerFeedback`), como instrução do dono, fora de `untrusted` (o que ele citou de fora fica dentro, INV-004).
 *
 * Quando refazer agora não cabe (já há uma execução andando, a entrega não tem caminho de refazer, o produto não está num estágio que
 * permita), nada é forçado: a resposta diz por quê, e a próxima versão daquela entrega já leva a queixa.
 */
import type { FeedbackRedo } from '@homefy/contracts/learning';
import type { VideoProviderId } from '@homefy/contracts';
import { AppError, uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import { requestAdsPlan } from '../ads/request';
import type { CreativesConfig } from '../creatives/config';
import { lastIntake } from '../creatives/preflight';
import { requestCreativeRound } from '../creatives/request';
import type { VideoProviderCatalog } from '../creatives/video-providers';
import { emit } from '../ledger/emit';
import type { JobQueue } from '../lib/queue';
import { RETENTION_QUEUES } from '../retention/queues';
import { readDelivery, type Delivery } from './deliveries';

export interface RedoDeps {
  /** A fila (o rascunho de e-mail vai por ela). `null`: sem fila neste processo, o rascunho não é pedido agora. */
  jobs: JobQueue | null;
  creatives: CreativesConfig;
  videoProviders: VideoProviderCatalog;
  fakeConnectors: boolean;
  storeTimeZone: string;
  clock: () => Date;
}

const queued = (detail: string): FeedbackRedo => ({ status: 'queued', detail });
const later = (detail: string): FeedbackRedo => ({ status: 'not_available', detail });
const NEXT_VERSION = 'A próxima versão já leva a sua queixa.';

/** Os artefatos do fluxo de venda (A1 a A4): refazer é reenviar o produto (o playbook roda de novo, e cada agente lê a queixa dele). */
const SALES_KINDS = new Set(['intel_brief', 'evidence_pack', 'strategy', 'copy', 'html']);

export async function redoDelivery(
  tx: PoolClient,
  delivery: Delivery,
  deps: RedoDeps,
): Promise<FeedbackRedo> {
  switch (delivery.kind) {
    case 'retention_draft':
      return redoRetention(tx, delivery, deps);
    case 'artifact': {
      const kind = delivery.line.split(':')[2] ?? '';
      const productId = delivery.productId as string;
      if (kind === 'creative_brief') return attempt(tx, () => redoCreatives(tx, productId, deps));
      if (kind === 'ad_plan') {
        return attempt(tx, async () => {
          await requestAdsPlan(tx, productId, null, deps);
          return queued('Pedi um plano novo ao Estrategista de Anúncios, com a sua queixa.');
        });
      }
      if (SALES_KINDS.has(kind)) return attempt(tx, () => resubmitSales(tx, productId));
      return later(NEXT_VERSION);
    }
    case 'creative':
      return attempt(tx, () => redoCreatives(tx, delivery.productId as string, deps));
    case 'page_asset':
      return later(`As imagens voltam com a próxima página. ${NEXT_VERSION}`);
    case 'insight_report':
      return later(`A retro é semanal. ${NEXT_VERSION}`);
    case 'agent_task': {
      const produced = await producedBy(tx, delivery.id);
      return produced ? redoDelivery(tx, produced, deps) : later(NEXT_VERSION);
    }
  }
}

/** A entrega que a tarefa produziu (artefato, rascunho ou retro), para refazer pelo caminho dela. */
async function producedBy(tx: PoolClient, taskId: string): Promise<Delivery | null> {
  for (const [kind, table] of [
    ['artifact', 'artifacts'],
    ['retention_draft', 'retention_drafts'],
    ['insight_report', 'insight_reports'],
  ] as const) {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE produced_by_task = $1 LIMIT 1`,
      [taskId],
    );
    if (rows[0]) return readDelivery(tx, { kind, id: rows[0].id });
  }
  return null;
}

const OWNER_FACING = new Set<AppError['kind']>([
  'validation',
  'not_found',
  'conflict',
  'forbidden',
]);

/** Uma recusa que o dono entende (já há rodada, estágio errado...) vira "agora não", sem desfazer a queixa (ponto de salvamento). */
async function attempt(tx: PoolClient, fn: () => Promise<FeedbackRedo>): Promise<FeedbackRedo> {
  await tx.query('SAVEPOINT learning_redo');
  try {
    const result = await fn();
    await tx.query('RELEASE SAVEPOINT learning_redo');
    return result;
  } catch (error) {
    if (error instanceof AppError && OWNER_FACING.has(error.kind)) {
      await tx.query('ROLLBACK TO SAVEPOINT learning_redo');
      return later(`${error.message} ${NEXT_VERSION}`.slice(0, 600));
    }
    throw error;
  }
}

async function redoRetention(
  tx: PoolClient,
  delivery: Delivery,
  deps: RedoDeps,
): Promise<FeedbackRedo> {
  const flow = delivery.line.slice('retention:'.length);
  if (!deps.jobs) return later(`O redator de e-mails não está ligado aqui. ${NEXT_VERSION}`);
  const id = await deps.jobs.send(RETENTION_QUEUES.draft, { flow, requestId: uuidv7() }, { tx });
  // Com um pedido já na fila, ele é que roda, e já lê a queixa (o runtime a junta na hora de rodar).
  return queued(
    id === null
      ? 'Já havia um rascunho na fila: ele já sai com a sua queixa.'
      : 'Pedi uma versão nova ao Redator de Retenção, com a sua queixa.',
  );
}

/** A rodada seguinte com os mesmos provedores da última (ou o padrão), pelo mesmo pedido da tela de criativos. */
async function redoCreatives(
  tx: PoolClient,
  productId: string,
  deps: RedoDeps,
): Promise<FeedbackRedo> {
  const { rows } = await tx.query<{ providers: VideoProviderId[] | null }>(
    `SELECT context -> 'creative' -> 'providers' AS providers FROM workflow_runs
      WHERE subject_type = 'product' AND subject_id = $1 AND context ? 'creative'
      ORDER BY started_at DESC LIMIT 1`,
    [productId],
  );
  await requestCreativeRound(
    tx,
    productId,
    { providers: rows[0]?.providers ?? null, note: null },
    deps,
  );
  return queued('Pedi uma rodada nova ao Diretor de Criação, com a sua queixa.');
}

/**
 * O fluxo de venda de novo, com o último envio do produto (o mesmo `product.submitted` que a reescrita usa): só para um produto parado na fila
 * de entrada ou bloqueado, sem execução viva nem pedido esperando (o orquestrador confere de novo ao receber o evento).
 */
async function resubmitSales(tx: PoolClient, productId: string): Promise<FeedbackRedo> {
  const found = await tx.query<{ stage: string }>(
    'SELECT stage FROM products WHERE id = $1 FOR UPDATE',
    [productId],
  );
  const stage = found.rows[0]?.stage;
  if (!stage) return later(NEXT_VERSION);
  const live = await tx.query(
    `SELECT 1 FROM workflow_runs
      WHERE subject_type = 'product' AND subject_id = $1 AND state IN ('running', 'waiting', 'blocked') LIMIT 1`,
    [productId],
  );
  const waiting = await tx.query(
    `SELECT 1 FROM events e
      WHERE e.type = 'product.submitted' AND e.subject_type = 'product' AND e.subject_id = $1
        AND NOT EXISTS (SELECT 1 FROM workflow_runs r WHERE r.context ->> 'startedByEvent' = e.id::text)
      LIMIT 1`,
    [productId],
  );
  if (live.rows.length > 0 || waiting.rows.length > 0) {
    return later(`Já há uma execução deste produto andando. ${NEXT_VERSION}`);
  }
  if (stage !== 'INTAKE' && stage !== 'BLOCKED') {
    return later(`O produto está em ${stage}: não refaço a página agora. ${NEXT_VERSION}`);
  }
  const intake = await lastIntake(tx, productId);
  if (!intake) return later(`Este produto não passou pelo envio do Alfred. ${NEXT_VERSION}`);
  await emit(tx, {
    type: 'product.submitted',
    subject: { type: 'product', id: productId },
    actor: 'operator',
    payload: intake,
  });
  return queued('Mandei o produto de novo para o fluxo da página, com a sua queixa.');
}
