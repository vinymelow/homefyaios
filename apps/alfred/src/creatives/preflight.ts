/**
 * As conferências de ANTES de uma rodada de criativos (M5; ADR-041 pontos 1 e 3; RECONCILIATION G-108, G-124): o que a rota do pedido
 * (`POST /api/products/:id/creatives`), o orquestrador (ao abrir a execução) e o motor `creatives.produce` (ao gravar os vídeos)
 * precisam saber, escrito UMA vez para as três respostas nunca divergirem. Todas só leem, e dizem em português o que falta: recusar
 * aqui custa nada, e uma linha de vídeo que a política nega não volta (a máquina de estados do banco não tem essa aresta).
 */
import type { ProductStage, VideoProviderId } from '@homefy/contracts';
import { Intake } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import { allowedSeconds, type VideoProviderCatalog } from './video-providers';

/** O playbook do fluxo de criativos (um arquivo em `knowledge/playbooks`). */
export const CREATIVE_PLAYBOOK_ID = 'PLB-CREATIVE-001';

/** Em que estágio uma rodada pode começar: a página está no ar, ou a rodada anterior terminou sem aprovados o bastante (G-108, G-125). */
export const CREATIVE_START_STAGES: readonly ProductStage[] = [
  'PUBLISHED',
  'AD_TEST_READY',
  'CREATIVE_REVIEW',
];

/** As chaves dos três tetos que autorizam o gasto com vídeo (`limits`, POL-LIMITS-001) e como o dono as conhece. */
export const VIDEO_CAP_KEYS = [
  { key: 'ai.video_max_cents', label: 'o teto por vídeo' },
  { key: 'ai.daily_cap_cents', label: 'o teto de IA do dia' },
  { key: 'ai.cost_per_product_cap_micros', label: 'o teto de IA por produto' },
] as const;

/** Os tetos que o dono definiu, por chave (`limits.value` é `numeric`: vem como texto, e aqui vira número). */
export async function readVideoCaps(db: Queryable): Promise<Map<string, number>> {
  const { rows } = await db.query<{ key: string; value: string }>(
    'SELECT key, value::text AS value FROM limits WHERE key = ANY($1::text[])',
    [VIDEO_CAP_KEYS.map((c) => c.key)],
  );
  return new Map(rows.map((r) => [r.key, Number(r.value)]));
}

/** Os tetos que ainda faltam, como o dono os chama. Vazio = os três estão definidos. */
export async function missingVideoCaps(db: Queryable): Promise<string[]> {
  const caps = await readVideoCaps(db);
  return VIDEO_CAP_KEYS.filter((c) => !caps.has(c.key)).map((c) => c.label);
}

/** A frase de quando faltam tetos (a mesma na rota e no motor). */
export const capsMissingMessage = (missing: readonly string[]): string =>
  `Defina ${missing.join(', ')} antes de gerar vídeos (painel de tetos, com a passkey). Sem os três tetos nada é gerado nem gasto.`;

/** O que o dono informou no último envio do produto (o job do agente leva o `intake`); `null` se o produto nunca foi enviado. */
export async function lastIntake(db: Queryable, productId: string): Promise<Intake | null> {
  const { rows } = await db.query<{ payload: unknown }>(
    `SELECT payload FROM events WHERE type = 'product.submitted' AND subject_id = $1 ORDER BY seq DESC LIMIT 1`,
    [productId],
  );
  const parsed = Intake.safeParse(rows[0]?.payload);
  return parsed.success ? parsed.data : null;
}

/** O que o A6 lê e ainda não existe, em português; `null` se está tudo. */
export async function missingForCreatives(
  db: Queryable,
  productId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ intel: boolean; copy: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM artifacts WHERE product_id = $1 AND kind = 'intel_brief') AS intel,
            EXISTS (SELECT 1 FROM artifacts WHERE product_id = $1 AND kind = 'copy' AND status IN ('audited', 'published')) AS copy`,
    [productId],
  );
  if (!rows[0]?.intel) return 'O produto ainda não tem o Intel Brief do Analista de Produto.';
  if (!rows[0]?.copy) return 'A copy do produto ainda não foi aprovada pelo Auditor.';
  return null;
}

/** Já há uma rodada de criativos andando (ou parada à espera do dono) para o produto? */
export async function hasActiveCreativeRun(db: Queryable, productId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM workflow_runs
      WHERE playbook_id = $1 AND subject_type = 'product' AND subject_id = $2
        AND state IN ('running', 'waiting', 'blocked')`,
    [CREATIVE_PLAYBOOK_ID, productId],
  );
  return rows.length > 0;
}

/** O provedor tem o uso comercial confirmado pelo dono (P3)? Senão, a frase; `null` se pode gerar. */
export function providerLicenseProblem(
  catalog: VideoProviderCatalog,
  id: VideoProviderId,
): string | null {
  return catalog.get(id).commercial_use_ok
    ? null
    : `O provedor ${id} ainda não tem o uso comercial confirmado por você (pendência P3): nada foi gerado.`;
}

/** As durações (em segundos) que TODOS os provedores aceitam; vazio = não há vídeo que sirva aos dois (o bake-off precisa de uma). */
export function commonSeconds(
  catalog: VideoProviderCatalog,
  providers: readonly VideoProviderId[],
): number[] {
  const [first, ...rest] = providers;
  if (!first) return [];
  const lists = rest.map((id) => allowedSeconds(catalog.get(id)));
  return allowedSeconds(catalog.get(first)).filter((s) => lists.every((l) => l.includes(s)));
}
