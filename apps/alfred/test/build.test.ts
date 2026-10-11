/**
 * O artefato de produção (T-009): o que vai para a imagem é `dist/`, gerado pelo esbuild, não o código-fonte. Empacotar
 * muda o jeito como o código resolve módulos, caminhos e nomes de classe; estes testes provam que o ARTEFATO sobe,
 * responde, migra e encerra limpo.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPool,
  installQueueSchema,
  ROLE_NAMES,
  verifyGrants,
  type RoleName,
} from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { testRolePassword } from '@homefy/db/testing/constants';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAlfred, entryPoints, RESOURCES } from '../build';
import { rolePasswordVariable } from '../src/config';
import { allQueueSpecs } from '../src/queues';
import { emitSample, runCli, startProcess, waitFor } from './helpers';

let outdir: string;
let dist: string;
let db: TestDatabase;

beforeAll(async () => {
  outdir = mkdtempSync(join(tmpdir(), 'homefy-alfred-build-'));
  dist = join(outdir, 'dist');
  await buildAlfred(dist);
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: allQueueSpecs() }); // o migrador cria as filas; aqui, o teste
}, 180_000);
afterAll(async () => {
  await db?.close();
  rmSync(outdir, { recursive: true, force: true });
});

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

describe('o pacote de produção', () => {
  it('gera um arquivo por processo e pelo CLI, e leva as migrações junto', () => {
    const names = entryPoints().map((file) => file.split('/').at(-1));
    expect(names).toEqual(
      expect.arrayContaining(['cli.ts', 'main.agents.ts', 'main.api.ts', 'main.scheduler.ts']),
    );
    for (const name of names)
      expect(existsSync(join(dist, (name ?? '').replace(/\.ts$/, '.js')))).toBe(true);
    expect(existsSync(join(dist, 'migrations', '0001_foundation.up.sql'))).toBe(true);
  });

  it('leva junto o que o Alfred lê em tempo de execução: políticas, conhecimento, agentes e skills', () => {
    const resources = join(dist, 'resources');
    expect(existsSync(join(resources, 'knowledge', 'policies', 'POL-PAGE-001.yaml'))).toBe(true);
    expect(existsSync(join(resources, 'knowledge', 'brand', 'forbidden_claims.md'))).toBe(true);
    expect(existsSync(join(resources, '.claude', 'agents', 'a5-auditor.md'))).toBe(true);
    expect(existsSync(join(resources, '.claude', 'skills', 'pdp-assembly', 'SKILL.md'))).toBe(true);
    // O lock dos prompts vai junto: o alfred-agents confere os hashes ao subir.
    expect(existsSync(join(resources, '.claude', 'prompts.lock.json'))).toBe(true);
    // O que é do modo manual (hooks, configurações) não entra no pacote.
    expect(existsSync(join(resources, '.claude', 'settings.json'))).toBe(false);
  });

  it('a imagem de produção copia para o estágio de build tudo o que o empacotador leva (e o .dockerignore não corta)', () => {
    // O `build.ts` falha com ENOENT se um destes não estiver no contexto do estágio de build; o teste acima só vê a
    // máquina de desenvolvimento, onde tudo existe. Aqui se confere o Dockerfile e o .dockerignore, que são a imagem.
    const repo = join(import.meta.dirname, '..', '..', '..');
    const dockerfile = readFileSync(join(repo, 'apps', 'alfred', 'Dockerfile'), 'utf8');
    const ignored = readFileSync(join(repo, '.dockerignore'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
    const copies = dockerfile
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((words) => words[0] === 'COPY' && !words.some((w) => w.startsWith('--')))
      .map((words) => ({ from: words[1], to: words[2] }));
    expect(RESOURCES.length).toBeGreaterThan(0);
    for (const dir of RESOURCES) {
      expect(copies, `${dir} sem COPY no Dockerfile`).toContainEqual({ from: dir, to: dir });
      // Nem o próprio caminho nem uma pasta-mãe pode estar no .dockerignore.
      const parts = dir.split('/');
      for (let i = 1; i <= parts.length; i++) {
        expect(ignored, `${dir} cortado pelo .dockerignore`).not.toContain(
          parts.slice(0, i).join('/'),
        );
      }
    }
  });

  it('o CLI empacotado explica os comandos', async () => {
    const run = await runCli(join(dist, 'cli.js'), [], {});
    expect(run.code).toBe(0);
    expect(run.err).toContain('bootstrap');
    expect(run.err).toContain('migrate');
  });

  it('`migrate` empacotado acha as migrações ao lado do código e deixa o banco na matriz', async () => {
    // Um banco vazio no servidor do harness, com as MESMAS senhas de teste: trocar a senha de um papel (que é do
    // cluster) por outra derrubaria os demais arquivos de teste.
    const blank = await createTestDatabase({ migrated: false });
    try {
      const run = await runCli(join(dist, 'cli.js'), ['migrate'], {
        NODE_ENV: 'production',
        ALFRED_ENV: 'staging',
        MIGRATE_DATABASE_URL: blank.url('admin'),
        ...Object.fromEntries(
          ROLE_NAMES.map((role: RoleName) => [rolePasswordVariable(role), testRolePassword(role)]),
        ),
      });
      expect(run.code, run.err).toBe(0);
      expect(run.out).toContain('Migrações aplicadas: 0001_foundation');
      expect(await verifyGrants(blank.admin)).toEqual([]);
      const pool = createPool(blank.url('api_rw'), { max: 1 });
      try {
        const { rows } = await pool.query<{ who: string }>('SELECT session_user::text AS who');
        expect(rows[0]?.who).toBe('api_rw');
      } finally {
        await pool.end();
      }
    } finally {
      await blank.close();
    }
  });

  it('`alfred-api` empacotado sobe, responde /readyz e encerra limpo com SIGTERM', async () => {
    const port = await freePort();
    const r = startProcess(join(dist, 'main.api.js'), {
      NODE_ENV: 'test',
      DATABASE_URL: db.url('api_rw'),
      PORT: String(port),
      LOG_LEVEL: 'info',
    });

    const ready = await waitFor(
      'o alfred-api empacotado responder /readyz',
      async () => {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/readyz`);
          return res.status === 200 ? ((await res.json()) as { status: string }) : false;
        } catch {
          return false;
        }
      },
      { timeoutMs: 30_000, everyMs: 200 },
    );
    expect(ready.status).toBe('ready');

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).toContain('alfred-api no ar');
    expect(r.stdout()).not.toContain(new URL(db.url('api_rw')).password);
  });

  it('`alfred-scheduler` empacotado sobe, despacha o Ledger de verdade e encerra limpo', async () => {
    const r = startProcess(join(dist, 'main.scheduler.js'), {
      NODE_ENV: 'test',
      DATABASE_URL: db.url('scheduler_rw'),
      LOG_LEVEL: 'info',
    });
    await waitFor(
      'o scheduler empacotado subir',
      async () => r.stdout().includes('alfred-scheduler no ar'),
      {
        timeoutMs: 30_000,
        everyMs: 100,
      },
    );

    // Um evento real, emitido pelo código-fonte (papel api_rw): o scheduler EMPACOTADO é quem o despacha.
    const { seq } = await emitSample(db.pool('api_rw'), 'shopify.product.updated', 1);
    await waitFor('o evento ser despachado pelo processo empacotado', async () => {
      const { rowCount } = await db.admin.query(
        'SELECT 1 FROM event_dispatch WHERE event_seq = $1',
        [seq],
      );
      return rowCount === 1;
    });

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
  });

  it('`alfred-agents` empacotado sobe com os prompts conferidos contra o lock, em modo falso, e encerra limpo', async () => {
    const r = startProcess(join(dist, 'main.agents.js'), {
      NODE_ENV: 'test',
      DATABASE_URL: db.url('agents_rw'),
      LOG_LEVEL: 'info',
    });
    await waitFor(
      'o alfred-agents empacotado subir',
      async () => r.stdout().includes('alfred-agents no ar'),
      { timeoutMs: 30_000, everyMs: 100 },
    );
    expect(r.stdout()).toContain('roteiros falsos (sem modelo, sem custo)');
    // Os hashes dos prompts do pacote são os do repositório (o lock confere os dois).
    const { assembleAll } = await import('../src/agents/prompts');
    for (const [id, prompt] of assembleAll()) {
      expect(r.stdout(), id).toContain(prompt.hash.slice(0, 12));
    }
    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).not.toContain(new URL(db.url('agents_rw')).password);
  });

  it('configuração inválida derruba o processo empacotado com a mesma mensagem do código-fonte', async () => {
    const r = startProcess(join(dist, 'main.api.js'), {
      DATABASE_URL: 'mysql://usuario:SENHA-SECRETA@host/db',
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('DATABASE_URL deve ser uma URL postgres://');
    expect(r.stderr() + r.stdout()).not.toContain('SENHA-SECRETA');
  });
});
