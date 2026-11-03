/**
 * O Caddy de borda do e2e do domínio (M13; ADR-056): a imagem de produção (fixada por digest em `infra/compose.prod.yml`) com as MESMAS rotas de
 * `infra/caddy/routes.caddy` (`jarvis_gate_site`), só trocando o endereço do site (HTTP, sem certificado) e dos upstreams. Roda com `--network=host`:
 * leva o domínio de teste (`jarvis.localhost:<porta>`) à API e ao Jarvis da pilha. Precisa de Docker (a pilha nativa já precisa, para o Postgres).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, RUN_DIR } from './processes';

const IMAGE =
  process.env.CADDY_IMAGE ??
  /\$\{CADDY_IMAGE:-([^}]+)\}/.exec(
    readFileSync(join(REPO, 'infra/compose.prod.yml'), 'utf8'),
  )?.[1] ??
  'caddy:2';

export interface EdgeSite {
  /** `jarvis.localhost:3200` */
  address: string;
  /** Qual trecho de `routes.caddy` o site importa. */
  snippet: 'jarvis_gate_site' | 'internal_site';
}

export interface RunningEdge {
  stop(): void;
}

export function startEdge(
  name: string,
  site: EdgeSite,
  upstreams: { alfred: string; jarvis: string },
): RunningEdge {
  mkdirSync(RUN_DIR, { recursive: true });
  const file = join(RUN_DIR, `${name}.Caddyfile`);
  writeFileSync(
    file,
    `{\n\tauto_https off\n\tadmin off\n}\nimport /etc/caddy/caddy/routes.caddy\nhttp://${site.address} {\n\timport ${site.snippet}\n}\n`,
  );
  const container = `homefy-e2e-${name}-${process.pid}`;
  const id = execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '-d',
      '--network=host',
      '--name',
      container,
      '-v',
      `${file}:/etc/caddy/Caddyfile:ro`,
      '-v',
      `${join(REPO, 'infra/caddy')}:/etc/caddy/caddy:ro`,
      '-e',
      `ALFRED_UPSTREAM=${upstreams.alfred}`,
      '-e',
      `JARVIS_UPSTREAM=${upstreams.jarvis}`,
      // O site "interno" do teste aceita o próprio computador (a faixa da Tailscale não existe aqui).
      '-e',
      'TAILNET_RANGES=127.0.0.0/8',
      IMAGE,
    ],
    { encoding: 'utf8' },
  ).trim();
  return {
    stop() {
      spawnSync('docker', ['rm', '-f', id], { stdio: 'ignore' });
    },
  };
}

/** Espera o site responder (qualquer status): o Caddy subiu. `*.localhost` só resolve no Chromium, então a conexão vai ao 127.0.0.1 com o `Host` do site. */
export async function waitForEdge(origin: string, timeoutMs = 30_000): Promise<void> {
  const { host, port } = new URL(origin);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await fetch(`http://127.0.0.1:${port}/auth/google/entrar`, {
        redirect: 'manual',
        headers: { host },
      });
      return;
    } catch {
      if (Date.now() > deadline) throw new Error(`o Caddy de teste não respondeu em ${origin}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}
