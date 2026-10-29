/**
 * O ponto de entrada REAL do `alfred-agents` (`main.agents.ts`), como processo: sobe com o papel `agents_rw`, em modo falso,
 * consome a fila `agents.run` de verdade e grava a tarefa, o artefato e os fatos; encerra limpo. Recusa o papel errado, a
 * credencial de escrita (INV-001), o modo real sem chave e um prompt que mudou sem o lock (a avaliação é obrigatória).
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { resourceRoot } from '../src/lib/resources';
import { createRig, startRun, type Rig } from './orchestrator/rig';
import { startProcess, waitFor } from './helpers';

const ENTRY = fileURLToPath(new URL('../src/main.agents.ts', import.meta.url));
const run = (env: Record<string, string>) => startProcess(ENTRY, env);

let rig: Rig | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await rig?.close();
  rig = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('boot do alfred-agents', () => {
  it('sobe como agents_rw em modo falso, roda a tarefa do A1 pela fila de verdade e encerra limpo com SIGTERM', async () => {
    rig = await createRig();
    const r = run({ DATABASE_URL: rig.db.url('agents_rw'), NODE_ENV: 'test', LOG_LEVEL: 'info' });
    await waitFor('o alfred-agents subir', async () => r.stdout().includes('alfred-agents no ar'), {
      timeoutMs: 30_000,
      everyMs: 100,
    });
    expect(r.stdout()).toContain('roteiros falsos (sem modelo, sem custo)');

    // O orquestrador (neste processo, como scheduler_rw) cria a execução e enfileira o A1; o OUTRO processo o executa.
    const { productId } = await startRun(rig, {
      intake: {
        sourceUrl: 'https://supplier.example/item/fridge-rack',
        notes: '',
        unitCostCents: 610,
      },
    });
    const task = await waitFor(
      'a tarefa do A1 terminar no outro processo',
      async () => {
        const { rows } = (await rig?.admin.query<{ status: string; model: string }>(
          `SELECT status, model FROM agent_tasks WHERE product_id = $1 AND status <> 'running'`,
          [productId],
        )) ?? { rows: [] };
        return rows[0];
      },
      { timeoutMs: 40_000, everyMs: 200 },
    );
    expect(task).toEqual({ status: 'succeeded', model: 'sonnet' });
    const artifacts = await rig.admin.query<{ kind: string }>(
      'SELECT kind FROM artifacts WHERE product_id = $1',
      [productId],
    );
    expect(artifacts.rows).toEqual([{ kind: 'intel_brief' }]);
    const facts = await rig.admin.query<{ n: string }>(
      'SELECT count(*)::text AS n FROM product_facts WHERE product_id = $1',
      [productId],
    );
    expect(Number(facts.rows[0]?.n)).toBeGreaterThan(5);

    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
    expect(r.stdout()).not.toContain('erro interno da fila');
    expect(r.stdout()).not.toContain(new URL(rig.db.url('agents_rw')).password);
  });

  it('conectado como outro papel: não sobe (privilégio mínimo)', async () => {
    rig = await createRig();
    const r = run({ DATABASE_URL: rig.db.url('api_rw'), NODE_ENV: 'test' });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('precisa conectar como "agents_rw"');
  });

  it('INV-001 · variável de escrita no ambiente: não sobe, e não repete o valor', async () => {
    rig = await createRig();
    const r = run({
      DATABASE_URL: rig.db.url('agents_rw'),
      NODE_ENV: 'test',
      META_MCP_TOKEN_WRITE: 'valor-secreto-xyz',
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain(
      'credencial de escrita no ambiente do alfred-agents (INV-001): META_MCP_TOKEN_WRITE',
    );
    expect(r.stderr()).not.toContain('valor-secreto-xyz');
  });

  it('ADR-053: modo real sem a chave da Anthropic SOBE com os agentes desligados, relata o que falta e encerra limpo', async () => {
    rig = await createRig();
    const r = run({
      DATABASE_URL: rig.db.url('agents_rw'),
      NODE_ENV: 'production',
      ALFRED_ENV: 'staging',
      CONNECTORS_MODE: 'real',
    });
    await waitFor(
      'o alfred-agents subir degradado',
      async () => r.stdout().includes('alfred-agents no ar'),
      { timeoutMs: 30_000, everyMs: 100 },
    );
    expect(r.stdout()).toContain('falta a chave da Anthropic em Conexões');
    const { rows } = await rig.db
      .pool('api_rw')
      .query<{ integration: string; state: string; missing: string[] }>(
        `SELECT integration, state, missing FROM process_integrations WHERE process = 'alfred-agents' ORDER BY integration`,
      );
    expect(rows.find((x) => x.integration === 'anthropic')).toEqual({
      integration: 'anthropic',
      state: 'off',
      missing: ['anthropic.api_key'],
    });
    r.child.kill('SIGTERM');
    expect(await r.exit).toBe(0);
  });

  it('prompt que mudou sem o prompts.lock.json: não sobe (a avaliação do agente é obrigatória)', async () => {
    rig = await createRig();
    const resources = mkdtempSync(join(tmpdir(), 'homefy-resources-'));
    dirs.push(resources);
    const root = resourceRoot();
    cpSync(join(root, 'knowledge'), join(resources, 'knowledge'), { recursive: true });
    cpSync(join(root, '.claude'), join(resources, '.claude'), { recursive: true });
    const file = join(resources, '.claude', 'agents', 'a1-product-analyst.md');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\nUma regra nova que ninguém avaliou.\n`);

    const r = run({
      DATABASE_URL: rig.db.url('agents_rw'),
      NODE_ENV: 'test',
      RESOURCES_DIR: resources,
    });
    expect(await r.exit).toBe(1);
    expect(r.stderr()).toContain('prompts fora do prompts.lock.json');
    expect(r.stderr()).toContain('A1: o prompt mudou');
  });
});
