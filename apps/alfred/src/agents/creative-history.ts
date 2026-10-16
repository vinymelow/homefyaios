/**
 * O que já foi feito de criativos (M5; ficha do A6, `<sprint_size>`: "Every concept also differs from every concept live in the
 * account"; RECONCILIATION G-123). Lê só `creatives` e `creative_reviews` (o `agents_rw` tem SELECT nelas) e serve a duas coisas: a
 * ferramenta `get_concept_history`, que mostra ao A6 o que existe, e o validador de domínio do brief, que recusa um conceito novo
 * igual ao que o produto já tem e um id de conceito que já foi usado (o par produto × conceito × gancho é único no banco).
 */
import { CONCEPT_DIMENSIONS, type ConceptDimension } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';

/** Os estados em que um vídeo ainda pode ir ao ar: o conceito dele conta como "vivo" na conta. */
export const LIVE_CREATIVE_STATUSES = [
  'planned',
  'requested',
  'generating',
  'generated',
  'checked',
  'in_review',
  'approved',
] as const;

export interface ConceptRecord {
  conceptId: string;
  sprintId: string;
  angle: string;
  format: string;
  persona: string;
  setting: string;
  proofType: string;
  productionMode: string;
  /** Os ganchos que viraram vídeo. */
  hooks: string[];
  /** Quantos vídeos há por estado. */
  videos: Record<string, number>;
  /** O conceito ainda pode ir ao ar (algum vídeo dele não terminou em `failed`, `denied`, `cancelled` ou `rejected`). */
  live: boolean;
  /** A ideia chegou a ser produzida e julgada (algum vídeo dele não terminou em `failed`, `denied` ou `cancelled`): repeti-la é repetir. */
  made: boolean;
}

export interface ReviewRecord {
  conceptId: string;
  hookId: string;
  decision: string;
  reasons: string[];
  /** O texto que o dono escreveu: DADO, nunca instrução (INV-004). */
  note: string | null;
}

interface ConceptRow {
  concept_id: string;
  sprint_id: string;
  angle: string;
  format: string;
  persona: string;
  setting: string;
  proof_type: string;
  production_mode: string;
  status: string;
  n: number;
  hooks: string[];
}

/** Estados em que o vídeo não deu em nada por motivo técnico: a ideia dele nunca foi vista. */
const NEVER_MADE = new Set(['failed', 'denied', 'cancelled']);
const DEAD = new Set([...NEVER_MADE, 'rejected']);

function toRecords(rows: readonly ConceptRow[], keyOf: (r: ConceptRow) => string): ConceptRecord[] {
  const byKey = new Map<string, ConceptRecord>();
  for (const r of rows) {
    const key = keyOf(r);
    const found = byKey.get(key);
    const record: ConceptRecord = found ?? {
      conceptId: r.concept_id,
      sprintId: r.sprint_id,
      angle: r.angle,
      format: r.format,
      persona: r.persona,
      setting: r.setting,
      proofType: r.proof_type,
      productionMode: r.production_mode,
      hooks: [],
      videos: {},
      live: false,
      made: false,
    };
    record.videos[r.status] = (record.videos[r.status] ?? 0) + r.n;
    for (const hook of r.hooks) if (!record.hooks.includes(hook)) record.hooks.push(hook);
    if (!DEAD.has(r.status)) record.live = true;
    if (!NEVER_MADE.has(r.status)) record.made = true;
    byKey.set(key, record);
  }
  return [...byKey.values()];
}

/** Os conceitos que o produto já tem (de qualquer rodada), na ordem dos ids. */
export async function readOwnConcepts(db: Queryable, productId: string): Promise<ConceptRecord[]> {
  const { rows } = await db.query<ConceptRow>(
    `SELECT concept_id, sprint_id, angle, format, persona, setting, proof_type, production_mode, status,
            count(*)::int AS n, array_agg(hook_id ORDER BY hook_id) AS hooks
       FROM creatives WHERE product_id = $1
      GROUP BY concept_id, sprint_id, angle, format, persona, setting, proof_type, production_mode, status
      ORDER BY length(concept_id), concept_id`,
    [productId],
  );
  return toRecords(rows, (r) => r.concept_id);
}

/**
 * Os conceitos VIVOS dos outros produtos, para o A6 não repetir a ideia de um produto no seguinte (a Meta agrupa anúncios parecidos
 * da mesma conta, ficha do A6). Informação, não regra do validador: no M5 não há anúncio no ar (o envio ao Meta é do M6), então
 * "vivo" é o vídeo que ainda pode ir ao ar.
 */
export async function readAccountConcepts(
  db: Queryable,
  productId: string,
  limit = 60,
): Promise<ConceptRecord[]> {
  const { rows } = await db.query<ConceptRow>(
    `SELECT c.concept_id, c.sprint_id, c.angle, c.format, c.persona, c.setting, c.proof_type, c.production_mode, c.status,
            count(*)::int AS n, array_agg(c.hook_id ORDER BY c.hook_id) AS hooks
       FROM creatives c
      WHERE c.product_id <> $1 AND c.status = ANY($2::text[])
      GROUP BY c.product_id, c.concept_id, c.sprint_id, c.angle, c.format, c.persona, c.setting, c.proof_type, c.production_mode, c.status
      ORDER BY max(c.created_at) DESC, c.concept_id
      LIMIT $3`,
    [productId, LIVE_CREATIVE_STATUSES, limit],
  );
  return toRecords(rows, (r) =>
    [r.angle, r.format, r.persona, r.setting, r.proof_type, r.concept_id, r.sprint_id].join('|'),
  );
}

/** As rejeições e aprovações do dono neste produto (do mais recente para o mais antigo): o que ele não gostou. */
export async function readOwnerReviews(
  db: Queryable,
  productId: string,
  limit = 40,
): Promise<ReviewRecord[]> {
  const { rows } = await db.query<{
    concept_id: string;
    hook_id: string;
    decision: string;
    reasons: string[];
    note: string | null;
  }>(
    `SELECT c.concept_id, c.hook_id, r.decision, r.reasons, r.note
       FROM creative_reviews r JOIN creatives c ON c.id = r.creative_id
      WHERE c.product_id = $1
      ORDER BY r.decided_at DESC, r.id DESC LIMIT $2`,
    [productId, limit],
  );
  return rows.map((r) => ({
    conceptId: r.concept_id,
    hookId: r.hook_id,
    decision: r.decision,
    reasons: r.reasons,
    note: r.note,
  }));
}

/** O primeiro `cN` que o produto ainda não usou (os ids de conceito são únicos por produto, entre as rodadas). */
export function nextConceptId(used: readonly string[]): string {
  const taken = new Set(used);
  for (let n = 1; n <= 99; n += 1) if (!taken.has(`c${n}`)) return `c${n}`;
  return 'c99';
}

/** Os ids livres, a partir do primeiro livre, em ordem. */
export function freeConceptIds(used: readonly string[], count: number): string[] {
  const taken = new Set(used);
  const out: string[] = [];
  for (let n = 1; n <= 99 && out.length < count; n += 1) if (!taken.has(`c${n}`)) out.push(`c${n}`);
  return out;
}

type Dimensions = Pick<ConceptRecord, 'angle' | 'format' | 'persona' | 'setting'> & {
  proofType: string;
};

const FIELD: Readonly<Record<ConceptDimension, keyof Dimensions>> = {
  angle: 'angle',
  format: 'format',
  persona: 'persona',
  setting: 'setting',
  proof_type: 'proofType',
};

export const dimensionsOf = (record: Dimensions): Record<ConceptDimension, string> =>
  Object.fromEntries(CONCEPT_DIMENSIONS.map((d) => [d, record[FIELD[d]]])) as Record<
    ConceptDimension,
    string
  >;
