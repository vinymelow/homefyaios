/**
 * Monta a entrada do Auditor determinístico (`auditPage`) a partir do banco, sem depender do contexto de uma tarefa de
 * agente. Serve a dois usos: a ferramenta `audit_page` e a rede de segurança do A5 (`agents/tools/audit.ts`) e o adaptador de
 * fatos do motor de políticas, que reaudita a página com os dados de AGORA antes de decidir ou de reavaliar uma aprovação
 * (`policy/facts.ts`, IMPLEMENTATION.md §9.4).
 *
 * Só lê. Quem chama escolhe a versão exata do HTML (e da copy); sem escolha, vale a mais recente.
 */
import {
  CopyDoc,
  CreativeBrief,
  HtmlFragment,
  type ArtifactKind,
  type FactClass,
} from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import type { AuditFact, AuditInput } from './auditor';
import type { BriefAuditInput } from './brief';
import { readPolicyFacts } from './knowledge-facts';

export type AuditInputResult =
  | {
      ok: true;
      input: AuditInput;
      /** O HTML e a copy que entraram na auditoria (a versão exata). */
      htmlArtifactId: string;
      copyArtifactId: string | null;
      /** O HTML do artefato, já no formato do contrato. */
      fragment: HtmlFragment;
      copy: CopyDoc | null;
    }
  | { ok: false; reason: string };

export interface AuditInputOptions {
  productId: string;
  /** A versão exata do HTML a auditar; sem ela, a mais recente. */
  htmlArtifactId?: string | undefined;
  /** A versão exata da copy; sem ela, a que originou o HTML (a entrada da tarefa que o produziu) ou, na falta, a mais recente. */
  copyArtifactId?: string | undefined;
  /** O nome do fornecedor do envio, para quando o produto ainda não tem fornecedor cadastrado. */
  supplierFallback?: string | null | undefined;
  now: Date;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string | undefined;
}

interface ArtifactRow {
  id: string;
  version: number;
  content: unknown;
}

/** A versão pedida do artefato, ou a mais recente do tipo. */
async function readArtifactRow(
  db: Queryable,
  productId: string,
  kind: ArtifactKind,
  id: string | undefined | null,
): Promise<ArtifactRow | null> {
  const { rows } = id
    ? await db.query<ArtifactRow>(
        `SELECT id, version, content FROM artifacts WHERE id = $1 AND product_id = $2 AND kind = $3`,
        [id, productId, kind],
      )
    : await db.query<ArtifactRow>(
        `SELECT id, version, content FROM artifacts
          WHERE product_id = $1 AND kind = $2 ORDER BY version DESC LIMIT 1`,
        [productId, kind],
      );
  return rows[0] ?? null;
}

/** A copy de onde o HTML saiu: a que a tarefa do A4 recebeu como entrada (`agent_tasks.input.job.inputs`, o `AgentJob`). */
export async function originatingCopyId(
  db: Queryable,
  htmlArtifactId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ artifact_id: string | null }>(
    `SELECT i ->> 'artifactId' AS artifact_id
       FROM artifacts a
       JOIN agent_tasks t ON t.id = a.produced_by_task
       CROSS JOIN LATERAL jsonb_array_elements(
         CASE WHEN jsonb_typeof(t.input -> 'job' -> 'inputs') = 'array' THEN t.input -> 'job' -> 'inputs' ELSE '[]'::jsonb END
       ) AS i
      WHERE a.id = $1 AND i ->> 'kind' = 'copy'
      LIMIT 1`,
    [htmlArtifactId],
  );
  return rows[0]?.artifact_id ?? null;
}

export async function loadAuditInput(
  db: Queryable,
  options: AuditInputOptions,
): Promise<AuditInputResult> {
  const { productId } = options;
  const htmlRow = await readArtifactRow(db, productId, 'html', options.htmlArtifactId);
  if (!htmlRow) return { ok: false, reason: 'este produto ainda não tem página (html)' };
  const fragment = HtmlFragment.safeParse(htmlRow.content);
  if (!fragment.success) return { ok: false, reason: 'o HTML guardado não bate com o contrato' };

  const copyId = options.copyArtifactId ?? (await originatingCopyId(db, htmlRow.id));
  const copyRow = await readArtifactRow(db, productId, 'copy', copyId);
  const copy = copyRow ? CopyDoc.safeParse(copyRow.content) : null;
  const parsedCopy = copy?.success ? copy.data : null;

  const product = await db.query<{
    id: string;
    title: string;
    vendor: string | null;
    product_type: string | null;
    tags: string[];
    supplier_name: string | null;
  }>(
    `SELECT p.id, p.title, p.vendor, p.product_type, p.tags, s.name AS supplier_name
       FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
    [productId],
  );
  const row = product.rows[0];
  if (!row) return { ok: false, reason: 'produto inexistente' };
  const stock = await db.query<{ total: number | null }>(
    `SELECT sum(inventory_qty)::int AS total FROM product_variants WHERE product_id = $1 AND removed_at IS NULL`,
    [productId],
  );

  const { rows: factRows } = await db.query<{
    id: string;
    key: string;
    value: string;
    unit: string | null;
    class: FactClass;
    superseded_by: string | null;
  }>(
    `SELECT id, key, value, unit, class, superseded_by FROM product_facts
      WHERE product_id = $1 ORDER BY key, created_at, id`,
    [productId],
  );
  const facts: AuditFact[] = factRows.map((f) => ({
    id: f.id,
    key: f.key,
    value: f.value,
    unit: f.unit,
    class: f.class,
    supersededBy: f.superseded_by,
  }));

  return {
    ok: true,
    htmlArtifactId: htmlRow.id,
    copyArtifactId: copyRow?.id ?? null,
    fragment: fragment.data,
    copy: parsedCopy,
    input: {
      product: {
        id: row.id,
        title: row.title,
        vendor: row.vendor,
        productType: row.product_type,
        tags: row.tags,
        supplierName: row.supplier_name ?? options.supplierFallback ?? null,
        inventoryTotal: stock.rows[0]?.total ?? null,
      },
      html: fragment.data.html,
      copy: parsedCopy,
      facts,
      policies: readPolicyFacts(options.now, options.root),
      now: options.now,
      ref: htmlRow.id,
      ...(parsedCopy ? { awareness: parsedCopy.strategy.awareness } : {}),
    },
  };
}

// --- O roteiro de vídeo (M5) ---------------------------------------------------------------------------------------

export type BriefAuditInputResult =
  | {
      ok: true;
      input: BriefAuditInput;
      /** O brief que entrou na auditoria (a versão exata). */
      briefArtifactId: string;
      brief: CreativeBrief;
    }
  | { ok: false; reason: string };

export interface BriefAuditInputOptions {
  productId: string;
  /** A versão exata do brief a auditar; sem ela, a mais recente. */
  briefArtifactId?: string | undefined;
  /** O nome do fornecedor do envio, para quando o produto ainda não tem fornecedor cadastrado. */
  supplierFallback?: string | null | undefined;
  now: Date;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string | undefined;
}

/** Os fatos do produto (todos, com os substituídos: o Auditor diz que o fato citado foi substituído). */
export async function loadAuditFacts(db: Queryable, productId: string): Promise<AuditFact[]> {
  const { rows } = await db.query<{
    id: string;
    key: string;
    value: string;
    unit: string | null;
    class: FactClass;
    superseded_by: string | null;
  }>(
    `SELECT id, key, value, unit, class, superseded_by FROM product_facts
      WHERE product_id = $1 ORDER BY key, created_at, id`,
    [productId],
  );
  return rows.map((f) => ({
    id: f.id,
    key: f.key,
    value: f.value,
    unit: f.unit,
    class: f.class,
    supersededBy: f.superseded_by,
  }));
}

/** A entrada da auditoria determinística de um brief (`auditBrief`), a partir do banco. Só lê. */
export async function loadBriefAuditInput(
  db: Queryable,
  options: BriefAuditInputOptions,
): Promise<BriefAuditInputResult> {
  const { productId } = options;
  const row = await readArtifactRow(db, productId, 'creative_brief', options.briefArtifactId);
  if (!row) return { ok: false, reason: 'este produto ainda não tem brief de criativos' };
  const brief = CreativeBrief.safeParse(row.content);
  if (!brief.success) return { ok: false, reason: 'o brief guardado não bate com o contrato' };

  const product = await db.query<{ supplier_name: string | null }>(
    `SELECT s.name AS supplier_name FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
    [productId],
  );
  if (!product.rows[0]) return { ok: false, reason: 'produto inexistente' };
  const stock = await db.query<{ total: number | null }>(
    `SELECT sum(inventory_qty)::int AS total FROM product_variants WHERE product_id = $1 AND removed_at IS NULL`,
    [productId],
  );
  return {
    ok: true,
    briefArtifactId: row.id,
    brief: brief.data,
    input: {
      brief: brief.data,
      ref: row.id,
      product: {
        id: productId,
        supplierName: product.rows[0].supplier_name ?? options.supplierFallback ?? null,
        inventoryTotal: stock.rows[0]?.total ?? null,
      },
      facts: await loadAuditFacts(db, productId),
      policies: readPolicyFacts(options.now, options.root),
      now: options.now,
    },
  };
}
