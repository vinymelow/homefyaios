/**
 * O banco do X5 de imagens (M5b; ADR-046 ponto 3; IMPLEMENTATION.md §10.9): todo o SQL do laço do ativo num lugar só. O papel `executor_rw` só
 * tem estes caminhos (migrações 0020 e 0021): lê `page_assets`, `proposals`, `actions`, `cost_ledger` e o kill switch; escreve as COLUNAS DE
 * PRODUÇÃO de `page_assets` (estado, instante do envio, arquivo, custo, falha) e as transições que o gatilho dele aceita
 * (`requested → generating|failed`, `generating → generated|failed`), insere o custo em `cost_ledger` e emite eventos como `executor:X5`.
 *
 * Cada transição de estado e o evento que a conta vão na MESMA transação (INV-009).
 */
import type { ImageProviderId, PageAssetFailureCode, PageAssetMediaType } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type Queryable } from '@homefy/db';

/** O ativo como o X5 o enxerga. */
export interface AssetRow {
  id: string;
  productId: string;
  proposalId: string | null;
  slot: string;
  kind: 'image' | 'infographic' | 'gif';
  width: number;
  height: number;
  alt: string;
  textOnImage: string | null;
  referenceUrl: string;
  provider: ImageProviderId;
  estimateUsdMicros: number;
  clientRef: string;
  status: string;
  submitStartedAt: Date | null;
  costUsdMicros: number | null;
}

interface AssetSql {
  id: string;
  product_id: string;
  proposal_id: string | null;
  slot: string;
  kind: 'image' | 'infographic' | 'gif';
  width: number;
  height: number;
  alt: string;
  text_on_image: string | null;
  reference_url: string;
  provider: ImageProviderId;
  estimate_usd_micros: string;
  client_ref: string;
  status: string;
  submit_started_at: Date | null;
  cost_usd_micros: string | null;
}

const COLUMNS = `a.id, a.product_id, a.proposal_id, a.slot, a.kind, a.width, a.height, a.alt, a.text_on_image, a.reference_url, a.provider,
       a.estimate_usd_micros::text AS estimate_usd_micros, a.client_ref, a.status, a.submit_started_at,
       a.cost_usd_micros::text AS cost_usd_micros`;

const toAsset = (r: AssetSql): AssetRow => ({
  id: r.id,
  productId: r.product_id,
  proposalId: r.proposal_id,
  slot: r.slot,
  kind: r.kind,
  width: r.width,
  height: r.height,
  alt: r.alt,
  textOnImage: r.text_on_image,
  referenceUrl: r.reference_url,
  provider: r.provider,
  estimateUsdMicros: Number(r.estimate_usd_micros),
  clientRef: r.client_ref,
  status: r.status,
  submitStartedAt: r.submit_started_at,
  costUsdMicros: r.cost_usd_micros === null ? null : Number(r.cost_usd_micros),
});

export async function loadAssetByProposal(
  db: Queryable,
  proposalId: string,
): Promise<AssetRow | null> {
  const { rows } = await db.query<AssetSql>(
    `SELECT ${COLUMNS} FROM page_assets a WHERE a.proposal_id = $1`,
    [proposalId],
  );
  return rows[0] ? toAsset(rows[0]) : null;
}

export async function loadAsset(db: Queryable, id: string): Promise<AssetRow | null> {
  const { rows } = await db.query<AssetSql>(
    `SELECT ${COLUMNS} FROM page_assets a WHERE a.id = $1`,
    [id],
  );
  return rows[0] ? toAsset(rows[0]) : null;
}

export interface ImagePending {
  proposalId: string;
  /** `start`: liberada e sem ação; `resume`: ação começada cujo ativo parou além de `staleSeconds`. */
  kind: 'start' | 'resume';
}

/** O que o X5 de imagens tem a fazer: propostas de imagem liberadas sem ação e ativos parados além de `staleSeconds`. */
export async function findImageWork(
  db: Queryable,
  options: { actionType: string; staleSeconds: number; limit: number },
): Promise<ImagePending[]> {
  const { rows } = await db.query<{ proposal_id: string; kind: 'start' | 'resume' }>(
    `(SELECT p.id AS proposal_id, 'start' AS kind, p.created_at AS at
        FROM proposals p JOIN page_assets a ON a.proposal_id = p.id
       WHERE p.status IN ('allowed', 'approved') AND p.expires_at > now() AND p.action_type = $1 AND a.status = 'requested'
         AND NOT EXISTS (SELECT 1 FROM actions x WHERE x.proposal_id = p.id))
     UNION ALL
     (SELECT x.proposal_id, 'resume' AS kind, a.updated_at AS at
        FROM actions x JOIN proposals p ON p.id = x.proposal_id JOIN page_assets a ON a.proposal_id = p.id
       WHERE x.status = 'started' AND p.status = 'executing' AND p.action_type = $1
         AND a.status IN ('requested', 'generating')
         AND a.updated_at < now() - make_interval(secs => $2))
     ORDER BY at
     LIMIT $3`,
    [options.actionType, options.staleSeconds, options.limit],
  );
  return rows.map((r) => ({ proposalId: r.proposal_id, kind: r.kind }));
}

/**
 * `requested → generating`, com o instante do envio gravado ANTES de chamar o provedor (G-113). Quem passa por aqui é quem pode gastar:
 * a próxima passada que encontrar o ativo em `generating` sem custo sabe que um envio PODE ter acontecido.
 */
export async function beginGeneration(db: Queryable, assetId: string): Promise<boolean> {
  const done = await db.query(
    `UPDATE page_assets SET status = 'generating', submit_started_at = now() WHERE id = $1 AND status = 'requested'`,
    [assetId],
  );
  return done.rowCount === 1;
}

/**
 * O provedor entregou: o CUSTO entra no livro agora, antes de conferir e guardar o arquivo, para que um arquivo recusado depois continue
 * contado (dinheiro gasto é dinheiro gasto, INV-010). Exatamente uma vez: só quem muda `cost_usd_micros` de nulo a um valor insere.
 */
export async function recordProviderCost(
  pool: Pool,
  input: {
    assetId: string;
    productId: string;
    provider: ImageProviderId;
    costUsdMicros: number;
    meta: Record<string, unknown>;
  },
): Promise<boolean> {
  return withTransaction(pool, async (tx) => {
    const done = await tx.query(
      `UPDATE page_assets SET cost_usd_micros = $2, provider_meta = $3::jsonb
        WHERE id = $1 AND status = 'generating' AND cost_usd_micros IS NULL`,
      [input.assetId, input.costUsdMicros, JSON.stringify(input.meta)],
    );
    if (done.rowCount !== 1) return false;
    await tx.query(
      `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros, product_id, ref_type, ref_id)
       VALUES ($1, $2, 'image', 1, $3, $4, 'page_asset', $5)`,
      [uuidv7(), input.provider, input.costUsdMicros, input.productId, input.assetId],
    );
    return true;
  });
}

/** `generating → generated`: o arquivo no armazenamento, com tudo o que o descreve. Só vale se o custo já está no livro. */
export async function markGenerated(
  tx: Queryable,
  input: {
    assetId: string;
    mediaUri: string;
    sha256: string;
    bytes: number;
    mediaType: PageAssetMediaType;
    width: number;
    height: number;
  },
): Promise<boolean> {
  const done = await tx.query(
    `UPDATE page_assets
        SET status = 'generated', media_uri = $2, media_sha256 = $3, media_bytes = $4, media_type = $5,
            media_width = $6, media_height = $7, generated_at = now()
      WHERE id = $1 AND status = 'generating' AND cost_usd_micros IS NOT NULL`,
    [
      input.assetId,
      input.mediaUri,
      input.sha256,
      input.bytes,
      input.mediaType,
      input.width,
      input.height,
    ],
  );
  return done.rowCount === 1;
}

/** `requested|generating → failed`, com o motivo estável e a frase para o dono. `false` se o ativo já estava em outro estado. */
export async function markFailed(
  tx: Queryable,
  input: { assetId: string; code: PageAssetFailureCode; message: string },
): Promise<boolean> {
  const done = await tx.query(
    `UPDATE page_assets SET status = 'failed', failure_code = $2, failure_message = $3
      WHERE id = $1 AND status IN ('requested', 'generating')`,
    [input.assetId, input.code, input.message.slice(0, 500)],
  );
  return done.rowCount === 1;
}
