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
import { join } from 'node:path';
import { REPO, RUN_DIR } from './processes';

export function prepareLicensedResources(): string {
  const dir = join(RUN_DIR, 'resources');
  execFileSync(
    process.execPath,
    [join(REPO, 'infra', 'scripts', 'licensed-resources.mjs'), '--dir', dir],
    { stdio: 'ignore' },
  );
  process.env.E2E_RESOURCES_DIR = dir;
  return dir;
}
