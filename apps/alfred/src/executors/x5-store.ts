/**
 * O banco do executor X5, vídeo (M5; ADR-041 ponto 4): todo o SQL do laço do vídeo num lugar só, para a lógica (`x5.ts`) ler como a
 * sequência de etapas que é. O papel `executor_rw` só tem estes caminhos (migrações 0012 e 0015): lê `creatives`, `proposals`,
 * `actions`, `cost_ledger` e o kill switch; escreve as COLUNAS DE PRODUÇÃO de `creatives` (estado, job do provedor, arquivo, custo,
 * falha) e as transições que o gatilho dele aceita (`requested → generating|failed`, `generating → generated|failed`), insere o custo
 * em `cost_ledger` e emite eventos como `executor:X5`.
 *
 * Cada transição de estado e o evento que a conta vão na MESMA transação (INV-009).
 */
import {
  type CreativeFailureCode,
  type ProductionMode,
  type VideoProviderId,
} from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type Queryable } from '@homefy/db';
import type { VisualFindings } from '../creatives/frame-inspector';
import { lockVideoBudget } from '../policy/video-facts';

export type ProviderState = 'none' | 'submitting' | 'submitted' | 'succeeded' | 'failed';

/** O vídeo como o X5 o enxerga. `idleSeconds` e `submittedAgeSeconds` são pelo relógio do BANCO (o mesmo que carimbou as colunas). */
export interface CreativeRow {
  id: string;
  productId: string;
  proposalId: string | null;
  name: string;
  status: string;
  provider: VideoProviderId;
  productionMode: ProductionMode;
  estimateUsdMicros: number;
  clientRef: string;
  script: unknown;
  providerState: ProviderState;
  providerJobId: string | null;
  resumes: number;
  costUsdMicros: number | null;
  /** Há quantos segundos o vídeo andou pela última vez (`updated_at`). */
  idleSeconds: number;
  /** Há quantos segundos o pedido foi aceito pelo provedor; `null` antes disso. */
  submittedAgeSeconds: number | null;
}

interface CreativeSql {
  id: string;
  product_id: string;
  proposal_id: string | null;
  name: string;
  status: string;
  provider: VideoProviderId;
  production_mode: ProductionMode;
  estimate_usd_micros: string;
  client_ref: string;
  script: unknown;
  provider_state: ProviderState;
  provider_job_id: string | null;
  resumes: number;
  cost_usd_micros: string | null;
  idle_seconds: number;
  submitted_age_seconds: number | null;
}

const CREATIVE_COLUMNS = `c.id, c.product_id, c.proposal_id, c.name, c.status, c.provider, c.production_mode,
       c.estimate_usd_micros::text AS estimate_usd_micros, c.client_ref, c.script, c.provider_state, c.provider_job_id, c.resumes,
       c.cost_usd_micros::text AS cost_usd_micros,
       extract(epoch FROM (now() - c.updated_at))::float8 AS idle_seconds,
       extract(epoch FROM (now() - c.submitted_at))::float8 AS submitted_age_seconds`;

const toCreative = (r: CreativeSql): CreativeRow => ({
  id: r.id,
  productId: r.product_id,
  proposalId: r.proposal_id,
  name: r.name,
  status: r.status,
  provider: r.provider,
  productionMode: r.production_mode,
  estimateUsdMicros: Number(r.estimate_usd_micros),
  clientRef: r.client_ref,
  script: r.script,
  providerState: r.provider_state,
  providerJobId: r.provider_job_id,
  resumes: r.resumes,
  costUsdMicros: r.cost_usd_micros === null ? null : Number(r.cost_usd_micros),
  idleSeconds: Number(r.idle_seconds),
  submittedAgeSeconds: r.submitted_age_seconds === null ? null : Number(r.submitted_age_seconds),
});

// --- Leituras -------------------------------------------------------------------------------------------------------

export async function loadCreativeByProposal(
  db: Queryable,
  proposalId: string,
): Promise<CreativeRow | null> {
  const { rows } = await db.query<CreativeSql>(
    `SELECT ${CREATIVE_COLUMNS} FROM creatives c WHERE c.proposal_id = $1`,
    [proposalId],
  );
  return rows[0] ? toCreative(rows[0]) : null;
}

export async function loadCreative(db: Queryable, id: string): Promise<CreativeRow | null> {
  const { rows } = await db.query<CreativeSql>(
    `SELECT ${CREATIVE_COLUMNS} FROM creatives c WHERE c.id = $1`,
    [id],
  );
  return rows[0] ? toCreative(rows[0]) : null;
}

export interface Pending {
  proposalId: string;
  /** `start`: liberada e sem ação; `resume`: ação começada cujo vídeo parou além de `staleSeconds`. */
  kind: 'start' | 'resume';
}

/** O que o X5 tem a fazer: propostas de vídeo liberadas sem ação e vídeos parados além de `staleSeconds`. */
export async function findX5Work(
  db: Queryable,
  options: { actionType: string; staleSeconds: number; limit: number },
): Promise<Pending[]> {
  const { rows } = await db.query<{ proposal_id: string; kind: 'start' | 'resume' }>(
    `(SELECT p.id AS proposal_id, 'start' AS kind, p.created_at AS at
        FROM proposals p JOIN creatives c ON c.proposal_id = p.id
       WHERE p.status IN ('allowed', 'approved') AND p.expires_at > now() AND p.action_type = $1 AND c.status = 'requested'
         AND NOT EXISTS (SELECT 1 FROM actions a WHERE a.proposal_id = p.id))
     UNION ALL
     (SELECT a.proposal_id, 'resume' AS kind, c.updated_at AS at
        FROM actions a JOIN proposals p ON p.id = a.proposal_id JOIN creatives c ON c.proposal_id = p.id
       WHERE a.status = 'started' AND p.status = 'executing' AND p.action_type = $1
         AND c.status IN ('requested', 'generating')
         AND c.updated_at < now() - make_interval(secs => $2))
     ORDER BY at
     LIMIT $3`,
    [options.actionType, options.staleSeconds, options.limit],
  );
  return rows.map((r) => ({ proposalId: r.proposal_id, kind: r.kind }));
}

// --- Escritas -------------------------------------------------------------------------------------------------------

/**
 * Serializa a conta do gasto: a reavaliação da política (que soma o que está em voo) e a passagem do vídeo a `generating` (que o faz
 * contar como em voo) acontecem sob esta trava, numa transação só. Dois vídeos que chegam juntos não passam, cada um, por um teto
 * que juntos estouram (ADR-041 ponto 4).
 */
export async function withBudgetLock<T>(pool: Pool, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (tx) => {
    await lockVideoBudget(tx);
    return fn(tx);
  });
}

/**
 * Acrescenta ao `response` da ação o que a passada descobriu (a reavaliação da política, o envio, o custo). O vídeo leva várias passadas
 * e cada uma é um processo que pode cair: o que já foi decidido fica gravado, e a conclusão da ação parte do que está aqui.
 */
export async function mergeResponse(
  db: Queryable,
  actionId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  await db.query(
    `UPDATE actions SET response = COALESCE(response, '{}'::jsonb) || $2::jsonb WHERE id = $1 AND status = 'started'`,
    [actionId, JSON.stringify(patch)],
  );
}

/** `requested → generating`, com o instante e o estado "enviando" gravados ANTES de chamar o provedor (G-113). */
export async function beginGeneration(db: Queryable, creativeId: string): Promise<boolean> {
  const done = await db.query(
    `UPDATE creatives SET status = 'generating', provider_state = 'submitting', submit_started_at = now()
      WHERE id = $1 AND status = 'requested'`,
    [creativeId],
  );
  return done.rowCount === 1;
}

/** O provedor aceitou o pedido: o id do job e o instante. */
export async function markSubmitted(
  db: Queryable,
  creativeId: string,
  providerJobId: string,
): Promise<void> {
  await db.query(
    `UPDATE creatives SET provider_state = 'submitted', provider_job_id = $2, submitted_at = now()
      WHERE id = $1 AND status = 'generating' AND provider_state = 'submitting'`,
    [creativeId, providerJobId],
  );
}

/** O vídeo andou (uma consulta sem novidade): carimba `updated_at` para a varredura saber que a cadeia de consultas está viva. */
export async function heartbeat(db: Queryable, creativeId: string): Promise<void> {
  await db.query(`UPDATE creatives SET resumes = resumes WHERE id = $1 AND status = 'generating'`, [
    creativeId,
  ]);
}

/** Conta mais uma retomada (a varredura achou o vídeo parado) e devolve o total. */
export async function bumpResumes(db: Queryable, creativeId: string): Promise<number> {
  const { rows } = await db.query<{ resumes: number }>(
    `UPDATE creatives SET resumes = resumes + 1
      WHERE id = $1 AND status IN ('requested', 'generating') RETURNING resumes`,
    [creativeId],
  );
  return rows[0]?.resumes ?? 0;
}

/**
 * O provedor disse que terminou: o CUSTO entra no livro agora, antes de baixar o arquivo, para que um download que falha depois
 * continue contado (dinheiro gasto é dinheiro gasto, INV-010). Exatamente uma vez: só quem muda `submitted → succeeded` insere.
 */
export async function recordProviderSuccess(
  pool: Pool,
  input: {
    creativeId: string;
    productId: string;
    provider: VideoProviderId;
    seconds: number;
    costUsdMicros: number;
    meta: Record<string, unknown>;
  },
): Promise<boolean> {
  return withTransaction(pool, async (tx) => {
    const done = await tx.query(
      `UPDATE creatives SET provider_state = 'succeeded', cost_usd_micros = $2, provider_meta = $3::jsonb
        WHERE id = $1 AND status = 'generating' AND provider_state = 'submitted'`,
      [input.creativeId, input.costUsdMicros, JSON.stringify(input.meta)],
    );
    if (done.rowCount !== 1) return false;
    await tx.query(
      `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros, product_id, ref_type, ref_id)
       VALUES ($1, $2, 'video', $3, $4, $5, 'creative', $6)`,
      [
        uuidv7(),
        input.provider,
        input.seconds,
        input.costUsdMicros,
        input.productId,
        input.creativeId,
      ],
    );
    return true;
  });
}

/** `generating → generated`: o arquivo no armazenamento, com tudo o que o descreve. Só vale se o custo já está no livro. */
export async function markGenerated(
  tx: Queryable,
  input: {
    creativeId: string;
    mediaUri: string;
    sha256: string;
    bytes: number;
    mediaType: string;
    media: Record<string, unknown>;
    /** O que o inspetor de quadros viu (ou `unknown`): o motor de criativos o julga depois, sem tocar no arquivo. */
    visual: VisualFindings;
  },
): Promise<boolean> {
  const done = await tx.query(
    `UPDATE creatives SET status = 'generated', media_uri = $2, media_sha256 = $3, media_bytes = $4, media_type = $5,
            media = $6::jsonb, visual = $7::jsonb, generated_at = now()
      WHERE id = $1 AND status = 'generating' AND provider_state = 'succeeded' AND cost_usd_micros IS NOT NULL`,
    [
      input.creativeId,
      input.mediaUri,
      input.sha256,
      input.bytes,
      input.mediaType,
      JSON.stringify(input.media),
      JSON.stringify(input.visual),
    ],
  );
  return done.rowCount === 1;
}

/** `requested|generating → failed`, com o motivo estável e a frase para o dono. `false` se o vídeo já estava em outro estado. */
export async function markFailed(
  tx: Queryable,
  input: {
    creativeId: string;
    code: CreativeFailureCode;
    message: string;
    providerFailed: boolean;
  },
): Promise<boolean> {
  const done = await tx.query(
    `UPDATE creatives
        SET status = 'failed', failure_code = $2, failure_message = $3,
            provider_state = CASE WHEN $4::boolean AND provider_state IN ('submitting', 'submitted') THEN 'failed' ELSE provider_state END
      WHERE id = $1 AND status IN ('requested', 'generating')`,
    [input.creativeId, input.code, input.message.slice(0, 500), input.providerFailed],
  );
  return done.rowCount === 1;
}

/**
 * As fotos REAIS do produto que podem ir como referência a quem gera a partir delas (a Dreamina, ADR-050 ponto 6): as referências que o A3 já
 * escolheu para os ativos da página (`page_assets.reference_url`, sempre a foto real, nunca um ativo gerado). Só https; a capa (`packshot`)
 * primeiro; ordem estável (a mais antiga primeiro), para a mesma retomada mandar as mesmas fotos. O endereço é dado não confiável (INV-004): o
 * provedor o baixa, o Alfred não.
 */
export async function productReferenceImages(
  db: Queryable,
  productId: string,
  limit: number,
): Promise<string[]> {
  if (limit <= 0) return [];
  const { rows } = await db.query<{ url: string }>(
    `SELECT url FROM (
       SELECT DISTINCT ON (reference_url) reference_url AS url, reference_role AS role, created_at, id
         FROM page_assets
        WHERE product_id = $1 AND reference_url LIKE 'https://%' AND char_length(reference_url) <= 2000
        ORDER BY reference_url, created_at, id
     ) refs
     ORDER BY (role = 'packshot') DESC, created_at, id
     LIMIT $2`,
    [productId, limit],
  );
  return rows.map((r) => r.url);
}
