/**
 * Os recursos que os processos da Alfred leem (conhecimento, agentes e skills), numa cópia com a licença de uso comercial da Kling
 * confirmada: o que o dono faz na pendência P3 ao ler os termos. Os dois provedores de verdade nascem com a licença NÃO confirmada em
 * `knowledge/ops/video-providers.yaml`, o X5 recusa gerar sem ela, e o provedor de vídeo falso de rede fala o protocolo da Kling (ADR-041
 * ponto 14). O arquivo do repositório não é tocado: quem monta a cópia é `infra/scripts/licensed-resources.mjs`, que as duas pilhas usam.
 *
 * Os quatro processos da Alfred que leem o arquivo (api, agendador, agentes e executor) recebem `RESOURCES_DIR` apontando para a cópia, para
 * nenhum discordar dos outros sobre a licença.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, RUN_DIR } from './processes';

export function prepareLicensedResources(): string {
  const dir = join(RUN_DIR, 'resources');
  execFileSync(
    process.execPath,
    [join(REPO, 'infra', 'scripts', 'licensed-resources.mjs'), '--dir', dir],
    { stdio: 'ignore' },
  );
  tuneSocialForE2e(dir);
  process.env.E2E_RESOURCES_DIR = dir;
  return dir;
}

/** O teto de DMs por dia na cópia do e2e (M15; T-1611): baixo, para o spec chegar ao `daily_cap` com poucos comentários. */
export const E2E_DAILY_DM_CAP = 3;

/**
 * Na cópia (nunca no repositório): `daily_dm_cap` vira `E2E_DAILY_DM_CAP`. É um parâmetro do dono em `knowledge/ops/social.yaml`, e o teste o
 * ajusta como o dono ajustaria. Falha se o arquivo não tem exatamente uma linha `daily_dm_cap:` (mudou de forma).
 */
function tuneSocialForE2e(dir: string): void {
  const file = join(dir, 'knowledge', 'ops', 'social.yaml');
  const text = readFileSync(file, 'utf8');
  const matches = text.match(/^daily_dm_cap:\s*\d+\s*$/gm) ?? [];
  if (matches.length !== 1) {
    throw new Error(`esperava uma linha "daily_dm_cap:" em ${file}, achei ${matches.length}`);
  }
  writeFileSync(
    file,
    text.replace(/^daily_dm_cap:\s*\d+\s*$/m, `daily_dm_cap: ${E2E_DAILY_DM_CAP}`),
  );
}
