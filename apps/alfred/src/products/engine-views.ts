/**
 * O que o Jarvis lê (e o pouco que o dono escreve) sobre o trabalho do Product Engine num produto: as execuções com os passos
 * e as tarefas dos agentes (aba "Execuções"), os fatos com a fonte e o botão "confirmar" (aba "Fatos") e os artefatos com as
 * frases ligadas aos fatos (abas "Artefatos" e "Página"). IMPLEMENTATION.md §11.2 e §13.2; RECONCILIATION G-51 a G-53.
 *
 * Quase tudo é leitura com o papel `api_rw`. A única escrita é a confirmação de um fato, e ela só INSERE uma linha nova e marca
 * a anterior como substituída (um fato não se edita, G-30).
 */
import type {
  ArtifactDetail,
  ArtifactSummary,
  FactView,
  ProductArtifacts,
  ProductFacts,
  ProductRuns,
  RunStepView,
  RunView,
} from '@homefy/contracts';
import { HtmlFragment } from '@homefy/contracts/agents';
import { ConflictError, NotFoundError, uuidv7 } from '@homefy/core';
import type { PoolClient, Queryable } from '@homefy/db';
import { sanitizeHtml, textRuns } from '@homefy/html';
import { originatingCopyId } from '../audit/input';
import { emit } from '../ledger/emit';

const iso = (d: Date): string => d.toISOString();
const isoOrNull = (d: Date | null): string | null => (d ? iso(d) : null);

// --- Execuções ------------------------------------------------------------------------------------------------------

interface RunRow {
  id: string;
  playbook_id: string;
  playbook_version: string;
  state: RunView['state'];
  current_step: string | null;
  block_reason: string | null;
  context: { blockMessage?: string };
  started_at: Date;
  ended_at: Date | null;
  sla_due_at: Date | null;
  cost: number | null;
}

interface StepRow {
  run_id: string;
  id: string;
  step_key: string;
  attempt: number;
  seq: number;
  status: RunStepView['status'];
  outcome: {
    label?: string;
    verdict?: string;
    failure?: string;
    message?: string;
    proposalId?: string;
  } | null;
  started_at: Date | null;
  ended_at: Date | null;
  art_id: string | null;
  art_kind: string | null;
  art_version: number | null;
  task_id: string | null;
  agent: RunStepView['task'] extends infer T ? (T extends { agent: infer A } ? A : never) : never;
  model: string | null;
  prompt_version: string | null;
  task_status: 'running' | 'succeeded' | 'invalid_output' | 'budget_exceeded' | 'error' | null;
  num_turns: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd_micros: number | null;
  duration_ms: number | null;
  sdk_session_id: string | null;
  task_error: string | null;
  task_created_at: Date | null;
  task_finished_at: Date | null;
}

export const PRODUCT_RUNS_LIMIT = 10;

export async function listRuns(db: Queryable, productId: string): Promise<ProductRuns> {
  const runs = await db.query<RunRow>(
    `SELECT r.id, r.playbook_id, r.playbook_version, r.state, r.current_step, r.block_reason, r.context,
            r.started_at, r.ended_at, r.sla_due_at,
            (SELECT sum(t.cost_usd_micros)::bigint
               FROM agent_tasks t JOIN workflow_steps s ON s.id = t.step_id WHERE s.run_id = r.id) AS cost
       FROM workflow_runs r
      WHERE r.subject_type = 'product' AND r.subject_id = $1
      ORDER BY r.started_at DESC, r.id DESC
      LIMIT $2`,
    [productId, PRODUCT_RUNS_LIMIT],
  );
  if (runs.rows.length === 0) return { items: [] };

  // A resposta do orquestrador ao último pedido do dono em cada execução (`run.control_resolved`, G-62).
  const answers = await db.query<{
    run_id: string;
    command: 'cancel' | 'retry';
    applied: boolean;
    reason: RunView['lastControl'] extends infer L
      ? L extends { reason: infer R }
        ? R
        : never
      : never;
    ts: Date;
  }>(
    `SELECT DISTINCT ON (payload ->> 'runId')
            payload ->> 'runId' AS run_id, payload ->> 'command' AS command,
            (payload ->> 'applied')::boolean AS applied, payload ->> 'reason' AS reason, ts
       FROM events
      WHERE type = 'run.control_resolved' AND subject_type = 'product' AND subject_id = $1
        AND payload ->> 'runId' = ANY($2::text[])
      ORDER BY payload ->> 'runId', seq DESC`,
    [productId, runs.rows.map((r) => r.id)],
  );
  const lastControl = new Map(answers.rows.map((a) => [a.run_id, a]));

  // A tarefa mais recente de cada passo (uma tarefa que ficou velha é fechada e o trabalho recomeça, G-41).
  const steps = await db.query<StepRow>(
    `SELECT s.run_id, s.id, s.step_key, s.attempt, s.seq, s.status, s.outcome, s.started_at, s.ended_at,
            a.id AS art_id, a.kind AS art_kind, a.version AS art_version,
            t.id AS task_id, t.agent, t.model, t.prompt_version, t.status AS task_status, t.num_turns,
            t.input_tokens, t.output_tokens, t.cost_usd_micros, t.duration_ms, t.sdk_session_id,
            t.error AS task_error, t.created_at AS task_created_at, t.finished_at AS task_finished_at
       FROM workflow_steps s
       LEFT JOIN artifacts a ON a.id = s.output_artifact
       LEFT JOIN LATERAL (
         SELECT * FROM agent_tasks x WHERE x.step_id = s.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1
       ) t ON true
      WHERE s.run_id = ANY($1::uuid[])
      ORDER BY s.run_id, s.seq`,
    [runs.rows.map((r) => r.id)],
  );
  const byRun = new Map<string, RunStepView[]>();
  for (const row of steps.rows) {
    const view: RunStepView = {
      id: row.id,
      key: row.step_key,
      attempt: row.attempt,
      seq: row.seq,
      status: row.status,
      label: row.outcome?.label ?? row.outcome?.verdict ?? null,
      failure: row.outcome?.failure ?? null,
      message: row.outcome?.message ?? null,
      startedAt: isoOrNull(row.started_at),
      endedAt: isoOrNull(row.ended_at),
      outputArtifact:
        row.art_id && row.art_kind && row.art_version !== null
          ? { id: row.art_id, kind: row.art_kind, version: row.art_version }
          : null,
      task:
        row.task_id && row.model && row.prompt_version && row.task_status && row.task_created_at
          ? {
              id: row.task_id,
              agent: row.agent,
              model: row.model,
              promptVersion: row.prompt_version.slice(0, 12),
              status: row.task_status,
              numTurns: row.num_turns,
              inputTokens: row.input_tokens,
              outputTokens: row.output_tokens,
              costUsdMicros: row.cost_usd_micros,
              durationMs: row.duration_ms,
              // Sem sessão do SDK numa tarefa que terminou = veio do modo falso (nenhum modelo foi chamado).
              simulated: row.task_status !== 'running' && row.sdk_session_id === null,
              error: row.task_error,
              createdAt: iso(row.task_created_at),
              finishedAt: isoOrNull(row.task_finished_at),
            }
          : null,
      proposalId: row.outcome?.proposalId ?? null,
    };
    const list = byRun.get(row.run_id) ?? [];
    list.push(view);
    byRun.set(row.run_id, list);
  }

  return {
    items: runs.rows.map((r): RunView => ({
      id: r.id,
      playbookId: r.playbook_id,
      playbookVersion: r.playbook_version,
      state: r.state,
      currentStep: r.current_step,
      blockReason: r.block_reason,
      blockMessage: r.block_reason ? (r.context.blockMessage ?? null) : null,
      startedAt: iso(r.started_at),
      endedAt: isoOrNull(r.ended_at),
      slaDueAt: isoOrNull(r.sla_due_at),
      costUsdMicros: r.cost ?? 0,
      // Repetir só depois de uma parada (e nunca por teto de custo: esse o dono precisa entender antes), cancelar enquanto viva.
      canRetry: r.state === 'blocked' && r.block_reason !== 'cost_cap',
      canCancel: r.state === 'running' || r.state === 'waiting' || r.state === 'blocked',
      lastControl: ((a) =>
        a ? { command: a.command, applied: a.applied, reason: a.reason, at: iso(a.ts) } : null)(
        lastControl.get(r.id),
      ),
      steps: byRun.get(r.id) ?? [],
    })),
  };
}

// --- Fatos ----------------------------------------------------------------------------------------------------------

interface FactRow {
  id: string;
  key: string;
  value: string;
  unit: string | null;
  class: FactView['class'];
  verified_by: 'operator' | null;
  verified_at: Date | null;
  superseded_by: string | null;
  created_at: Date;
  evidence_id: string | null;
  evidence_kind: string | null;
  evidence_url: string | null;
  evidence_fetched_at: Date | null;
  cited_by: number;
}

const FACT_SELECT = `
  SELECT f.id, f.key, f.value, f.unit, f.class, f.verified_by, f.verified_at, f.superseded_by, f.created_at,
         e.id AS evidence_id, e.kind AS evidence_kind, e.url AS evidence_url, e.fetched_at AS evidence_fetched_at,
         (SELECT count(*)::int FROM copy_claims c
            WHERE f.id = ANY (c.fact_ids)
              AND c.artifact_id = (SELECT a.id FROM artifacts a
                                    WHERE a.product_id = f.product_id AND a.kind = 'copy'
                                    ORDER BY a.version DESC LIMIT 1)) AS cited_by
    FROM product_facts f LEFT JOIN evidence e ON e.id = f.evidence_id`;

const factView = (r: FactRow): FactView => ({
  id: r.id,
  key: r.key,
  value: r.value,
  unit: r.unit,
  class: r.class,
  evidence:
    r.evidence_id && r.evidence_kind && r.evidence_fetched_at
      ? {
          id: r.evidence_id,
          kind: r.evidence_kind,
          url: r.evidence_url,
          fetchedAt: iso(r.evidence_fetched_at),
        }
      : null,
  verifiedBy: r.verified_by,
  verifiedAt: isoOrNull(r.verified_at),
  supersededBy: r.superseded_by,
  createdAt: iso(r.created_at),
  citedBy: r.cited_by,
});

export async function listFacts(
  db: Queryable,
  productId: string,
  history: boolean,
): Promise<ProductFacts> {
  const { rows } = await db.query<FactRow>(
    `${FACT_SELECT}
      WHERE f.product_id = $1 AND ($2::boolean OR f.superseded_by IS NULL)
      ORDER BY (f.superseded_by IS NOT NULL), f.key, f.created_at, f.id`,
    [productId, history],
  );
  return { items: rows.map(factView) };
}

/**
 * O dono confirma um fato (`verified_by = operator`). Um fato não se edita: a API grava uma linha nova, do mesmo valor, como
 * FACT confirmado, e marca a anterior como substituída por ela. É a única forma de uma INFERENCE (ou de um UNVERIFIED) virar
 * FACT (G-39). As frases da copy que citavam o fato antigo continuam sustentadas: o sucessor tem o MESMO valor (G-52).
 */
export async function verifyFact(
  tx: PoolClient,
  productId: string,
  factId: string,
): Promise<{ fact: FactView; replaced: string }> {
  const found = await tx.query<{
    id: string;
    key: string;
    value: string;
    unit: string | null;
    class: FactView['class'];
    evidence_id: string | null;
    verified_by: string | null;
    superseded_by: string | null;
  }>(
    `SELECT id, key, value, unit, class, evidence_id, verified_by, superseded_by
       FROM product_facts WHERE id = $1 AND product_id = $2 FOR UPDATE`,
    [factId, productId],
  );
  const old = found.rows[0];
  if (!old) throw new NotFoundError('fact.not_found', 'Este fato não existe neste produto.');
  if (old.superseded_by) {
    throw new ConflictError(
      'fact.superseded',
      'Este fato já foi substituído por outro mais novo. Confirme o atual.',
    );
  }
  if (old.verified_by === 'operator') {
    throw new ConflictError('fact.already_verified', 'Este fato já está confirmado por você.');
  }

  const id = uuidv7();
  await tx.query(
    `INSERT INTO product_facts (id, product_id, key, value, unit, class, evidence_id, verified_by, verified_at)
     VALUES ($1, $2, $3, $4, $5, 'FACT', $6, 'operator', now())`,
    [id, productId, old.key, old.value, old.unit, old.evidence_id],
  );
  await tx.query('UPDATE product_facts SET superseded_by = $2 WHERE id = $1', [old.id, id]);
  await emit(tx, {
    type: 'fact.verified',
    subject: { type: 'product', id: productId },
    actor: 'operator',
    payload: { factId: id, replacedFactId: old.id, key: old.key, fromClass: old.class },
  });
  const { rows } = await tx.query<FactRow>(`${FACT_SELECT} WHERE f.id = $1`, [id]);
  return { fact: factView(rows[0] as FactRow), replaced: old.id };
}

// --- Artefatos ------------------------------------------------------------------------------------------------------

interface ArtifactRow {
  id: string;
  product_id: string;
  kind: ArtifactSummary['kind'];
  version: number;
  status: ArtifactSummary['status'];
  created_at: Date;
  produced_by_task: string | null;
  agent: ArtifactSummary['agent'];
  sdk_session_id: string | null;
  task_status: string | null;
}

const ARTIFACT_SELECT = `
  SELECT a.id, a.product_id, a.kind, a.version, a.status, a.created_at, a.produced_by_task,
         t.agent, t.sdk_session_id, t.status AS task_status
    FROM artifacts a LEFT JOIN agent_tasks t ON t.id = a.produced_by_task`;

const artifactSummary = (r: ArtifactRow): ArtifactSummary => ({
  id: r.id,
  kind: r.kind,
  version: r.version,
  status: r.status,
  createdAt: iso(r.created_at),
  agent: r.agent,
  taskId: r.produced_by_task,
  simulated:
    r.produced_by_task !== null && r.task_status !== 'running' && r.sdk_session_id === null,
});

export async function listArtifacts(db: Queryable, productId: string): Promise<ProductArtifacts> {
  const { rows } = await db.query<ArtifactRow>(
    `${ARTIFACT_SELECT} WHERE a.product_id = $1 ORDER BY a.created_at DESC, a.id DESC`,
    [productId],
  );
  return { items: rows.map(artifactSummary) };
}

/** Texto sem pontuação nem caixa, para casar a frase da copy com a linha da página. */
const norm = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export async function getArtifact(db: Queryable, id: string): Promise<ArtifactDetail | null> {
  const found = await db.query<ArtifactRow & { content: unknown }>(
    `SELECT a.id, a.product_id, a.kind, a.version, a.status, a.created_at, a.produced_by_task, a.content,
            t.agent, t.sdk_session_id, t.status AS task_status
       FROM artifacts a LEFT JOIN agent_tasks t ON t.id = a.produced_by_task
      WHERE a.id = $1`,
    [id],
  );
  const row = found.rows[0];
  if (!row) return null;
  const base = artifactSummary(row);
  const detail = (over: Partial<ArtifactDetail>): ArtifactDetail => ({
    ...base,
    productId: row.product_id,
    content: row.content,
    claims: [],
    page: null,
    ...over,
  });

  if (row.kind === 'copy') {
    const claims = await db.query<{ claim_id: string; text: string; fact_ids: string[] }>(
      `SELECT claim_id, text, fact_ids FROM copy_claims WHERE artifact_id = $1 ORDER BY claim_id`,
      [id],
    );
    return detail({
      claims: claims.rows.map((c) => ({ claimId: c.claim_id, text: c.text, factIds: c.fact_ids })),
    });
  }

  if (row.kind === 'html') {
    const fragment = HtmlFragment.safeParse(row.content);
    if (!fragment.success) return detail({});
    // O HTML sai SEMPRE passado de novo pelo sanitizador (G-44): o que o Jarvis põe no iframe não confia no que está no banco.
    const clean = sanitizeHtml(fragment.data.html).html;
    const copyId = await originatingCopyId(db, id);
    const claims = copyId
      ? (
          await db.query<{ claim_id: string; text: string; fact_ids: string[] }>(
            `SELECT claim_id, text, fact_ids FROM copy_claims WHERE artifact_id = $1`,
            [copyId],
          )
        ).rows
      : [];
    const claimIndex = claims.map((c) => ({ ...c, norm: norm(c.text) }));
    const runs = textRuns(clean).map((run) => {
      const n = norm(run.text);
      // Exata primeiro; depois, a frase da copy contida na linha da página (o A4 pode acrescentar um rótulo ao lado).
      const hit =
        claimIndex.find((c) => c.norm === n) ??
        claimIndex.find((c) => c.norm.length >= 12 && n.includes(c.norm));
      return {
        location: run.location,
        text: run.text,
        claimId: hit?.claim_id ?? null,
        factIds: hit?.fact_ids ?? [],
      };
    });
    return detail({
      content: { ...fragment.data, html: clean },
      page: { copyArtifactId: copyId, textRuns: runs },
    });
  }

  return detail({});
}
