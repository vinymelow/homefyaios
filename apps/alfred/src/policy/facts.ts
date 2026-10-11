/**
 * O adaptador de fatos do motor de políticas (E3; IMPLEMENTATION.md §9, RECONCILIATION G-50). A função `evaluate()` é pura:
 * quem consulta o mundo e monta o retrato dos fatos DO INSTANTE é este arquivo. Ele roda duas vezes por proposta que passa
 * pelo dono: quando a proposta chega e de novo quando o dono aprova (§9.4), sempre com os dados de agora.
 *
 * Regra de ouro (INV-011): fato que não se consegue provar fica AUSENTE do retrato, e a condição que depende dele não vale.
 * Nunca se inventa um valor para a política liberar.
 *
 * Os fatos de uma página (`shopify.publish_page`) vêm de duas fontes que se juntam como o runtime junta o A5 (G-43):
 *   1. o veredicto que o Auditor registrou para ESTE HTML (a tarefa A5 cujo alvo é o artefato da proposta);
 *   2. a auditoria determinística refeita agora sobre o HTML e os dados de hoje (léxico, ofertas ativas, política de entrega,
 *      fatos do produto). Se algo mudou desde o veredicto (uma oferta acabou, o dono corrigiu um fato), o pior dos dois vale.
 */
import { AuditVerdict, BLOCKING_CHECKS } from '@homefy/contracts/agents';
import { PublishPagePayload } from '@homefy/contracts/proposals';
import { getKillswitch, type Queryable } from '@homefy/db';
import { textRuns, validateHtml } from '@homefy/html';
import type { FactSnapshot, FactValue } from '@homefy/policy';
import { auditPage } from '../audit/auditor';
import { loadAuditInput } from '../audit/input';
import { mergeVerdicts } from '../audit/merge';

/** A proposta como está no banco (o que o motor precisa para decidir e para explicar). */
export interface StoredProposal {
  id: string;
  runId: string | null;
  proposedBy: string;
  actionType: string;
  target: Record<string, unknown>;
  payload: Record<string, unknown>;
  rationale: string;
  risk: 'low' | 'medium' | 'high';
  moneyAtRiskCents: number;
  status: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface FactsDeps {
  /** O instante da decisão (ofertas e calendário são datas da loja). */
  now: Date;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string | undefined;
}

type ProposalFacts = (
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
) => Promise<Record<string, FactValue>>;

/** Os fatos que cada tipo de ação sabe fornecer. Ação sem entrada aqui só tem os fatos da própria proposta. */
const ACTION_FACTS: Readonly<Record<string, ProposalFacts>> = {
  'shopify.publish_page': pageFacts,
  'shopify.update_description': pageFacts,
};

export async function loadSnapshot(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<FactSnapshot> {
  // Em sequência: `db` pode ser a conexão de uma transação, que não aceita consultas simultâneas.
  const killswitch = await getKillswitch(db);
  const autonomy = await db.query<{ action_type: string; level: number }>(
    'SELECT action_type, level FROM autonomy_levels',
  );
  const limits = await db.query<{ key: string; value: string }>(
    'SELECT key, value::text AS value FROM limits',
  );

  const facts: Record<string, FactValue> = {
    'proposal.action_type': proposal.actionType,
    'proposal.risk': proposal.risk,
    'proposal.money_at_risk_cents': proposal.moneyAtRiskCents,
  };
  const forAction = ACTION_FACTS[proposal.actionType];
  if (forAction) Object.assign(facts, await forAction(db, proposal, deps));

  return {
    killswitch: { level: killswitch.level },
    autonomy: Object.fromEntries(autonomy.rows.map((r) => [r.action_type, r.level])),
    limits: Object.fromEntries(
      limits.rows.flatMap((r) => {
        const value = Number(r.value);
        return Number.isFinite(value) ? [[r.key, value] as const] : [];
      }),
    ),
    facts,
  };
}

// --- Página ---------------------------------------------------------------------------------------------------------

const isBlocking = (issue: AuditVerdict['issues'][number]): boolean =>
  issue.severity === 'block' || BLOCKING_CHECKS.includes(issue.check);

/** O veredicto que o Auditor registrou para este HTML exato (a tarefa A5 mais recente com este alvo), ou `null`. */
async function storedVerdict(db: Queryable, htmlArtifactId: string): Promise<AuditVerdict | null> {
  const { rows } = await db.query<{ output: unknown }>(
    `SELECT output FROM agent_tasks
      WHERE agent = 'A5' AND status = 'succeeded' AND output -> 'target' ->> 'ref' = $1
      ORDER BY finished_at DESC LIMIT 1`,
    [htmlArtifactId],
  );
  const parsed = AuditVerdict.safeParse(rows[0]?.output);
  return parsed.success ? parsed.data : null;
}

/** Valores em dólar escritos no texto (`$12.99`, `US$1,299`, `$15`, `$5.5`; `R$` é outra moeda), em centavos inteiros (INV-010). */
export function moneyCentsIn(text: string): number[] {
  return [
    ...text.matchAll(/(?<![A-Za-z])(?:US)?\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g),
  ].map(
    (m) => Number((m[1] ?? '0').replaceAll(',', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0')),
  );
}

/**
 * Preço da página contra o espelho da Shopify (C2). Confere só os VALORES em dólar escritos na página: cada um precisa ser o
 * preço de uma variante (ou do produto) hoje. `null` quando não há o que comparar (o produto ainda não está na loja, saiu
 * dela, ou o espelho não tem preço): sem dado, a condição não vale. A conferência de variantes (nomes e opções) é do executor
 * do M3, que lê o produto ao vivo.
 */
export function pageMatchesShopify(
  pageText: readonly string[],
  mirror: { shopifyGid: string | null; removed: boolean; prices: readonly number[] },
): boolean | null {
  if (!mirror.shopifyGid || mirror.removed || mirror.prices.length === 0) return null;
  const allowed = new Set(mirror.prices);
  return pageText.every((text) => moneyCentsIn(text).every((cents) => allowed.has(cents)));
}

async function pageFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = PublishPagePayload.safeParse(proposal.payload);
  if (!payload.success) return facts; // sem alvo legível, nenhuma condição vale
  const { productId, htmlArtifactId } = payload.data;

  const product = await db.query<{
    stage: string;
    regulated: boolean;
    unit_cost_cents: number | null;
    shopify_gid: string | null;
    price_cents: number | null;
    removed_at: Date | null;
  }>(
    `SELECT stage, regulated, unit_cost_cents, shopify_gid, price_cents, removed_at FROM products WHERE id = $1`,
    [productId],
  );
  const row = product.rows[0];
  if (!row) return facts;
  facts['product.stage'] = row.stage;
  facts['product.regulated'] = row.regulated;
  facts['product.has_unit_cost'] = row.unit_cost_cents !== null;

  const built = await loadAuditInput(db, {
    productId,
    htmlArtifactId,
    now: deps.now,
    root: deps.root,
  });
  if (!built.ok) {
    // O HTML da proposta não existe ou não bate com o contrato: não há o que liberar.
    facts['audit.verdict'] = 'NONE';
    return facts;
  }

  const code = auditPage(built.input);
  const stored = await storedVerdict(db, htmlArtifactId);
  const merged = stored ? mergeVerdicts(stored, code) : code;
  facts['audit.verdict'] = stored ? merged.verdict : 'NONE';
  facts['audit.issue_count'] = merged.issues.length;
  facts['audit.blocking_issue_count'] = merged.issues.filter(isBlocking).length;
  facts['audit.claims_ok'] = !merged.issues.some((i) => i.check === 'C1');
  facts['audit.legal_review_suggested'] = merged.legal_review_suggested;

  const awareness = built.copy?.strategy.awareness;
  facts['audit.html_valid'] = validateHtml(
    built.fragment.html,
    awareness ? { awareness } : {},
  ).passed;
  facts['audit.html_bytes'] = Buffer.byteLength(built.fragment.html, 'utf8');

  const variants = await db.query<{ price_cents: number | null }>(
    `SELECT price_cents FROM product_variants WHERE product_id = $1 AND removed_at IS NULL`,
    [productId],
  );
  const prices = [row.price_cents, ...variants.rows.map((v) => v.price_cents)].filter(
    (p): p is number => p !== null,
  );
  const matches = pageMatchesShopify(
    textRuns(built.fragment.html).map((r) => r.text),
    { shopifyGid: row.shopify_gid, removed: row.removed_at !== null, prices },
  );
  if (matches !== null) facts['product.page_matches_shopify'] = matches;
  return facts;
}
