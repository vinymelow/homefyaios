/**
 * Os parâmetros do fluxo dos ativos da página (`knowledge/ops/page-assets.yaml`; ADR-046 pontos 3, 6 e 10; RECONCILIATION G-163). Número que o
 * dono pode querer mudar mora em arquivo revisado, nunca fixo no código; arquivo inválido derruba o boot com a lista de TODOS os problemas.
 * O dinheiro não está aqui: os tetos `ai.site.*` vivem em `limits`, definidos pelo dono (sem eles nenhuma imagem é gerada, INV-011).
 *
 * `IMAGE_PROVIDER` (o id, sem credencial) diz QUAL provedor o motor planeja; só o executor tem a chave dele (INV-001).
 */
import { readFileSync } from 'node:fs';
import { ImageProviderId } from '@homefy/contracts';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

export class PageAssetsConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`parâmetros dos ativos da página inválidos:\n  - ${problems.join('\n  - ')}`);
    this.name = 'PageAssetsConfigError';
    this.problems = problems;
  }
}

const Ttl = z
  .number()
  .int()
  .min(1)
  .max(24 * 14);

/**
 * Onde o dono aprova as imagens (M12; ADR-054 ponto 6): `with_page` (padrão) une a porta 3 à porta 4: as imagens geradas entram na página e o
 * dono as vê no cartão de PUBLICAR, que é o que aprova ou rejeita; `separate_card` é o cartão próprio dos ativos (M5b), a reserva.
 */
export const ApproveGate = z.enum(['with_page', 'separate_card']);
export type ApproveGate = z.infer<typeof ApproveGate>;

export const PageAssetsConfig = z.strictObject({
  version: z.literal(1),
  produce: z.strictObject({ proposal_ttl_hours: Ttl }),
  approve: z.strictObject({ proposal_ttl_hours: Ttl, gate: ApproveGate.default('with_page') }),
});
export type PageAssetsConfig = z.infer<typeof PageAssetsConfig>;

export function parsePageAssetsConfig(text: string): PageAssetsConfig {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (error) {
    throw new PageAssetsConfigError([
      `YAML inválido (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    ]);
  }
  const parsed = PageAssetsConfig.safeParse(doc);
  if (!parsed.success) {
    throw new PageAssetsConfigError(
      parsed.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`),
    );
  }
  return parsed.data;
}

export function loadPageAssetsConfig(
  path = knowledgePath('ops/page-assets.yaml'),
): PageAssetsConfig {
  return parsePageAssetsConfig(readFileSync(path, 'utf8'));
}

/** O provedor de imagem que o motor planeja (`IMAGE_PROVIDER`); `null` = não configurado: nenhuma imagem é planejada (INV-011). */
export function readImageProviderId(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ImageProviderId | null {
  const raw = env.IMAGE_PROVIDER?.trim();
  if (raw === undefined || raw === '') return null;
  const parsed = ImageProviderId.safeParse(raw);
  if (!parsed.success) {
    throw new PageAssetsConfigError([
      `IMAGE_PROVIDER deve ser um de: ${ImageProviderId.options.join(', ')}`,
    ]);
  }
  return parsed.data;
}
