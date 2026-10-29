/**
 * O X5 com a Dreamina (M11, T-1110; ADR-050 pontos 4 e 5), com Postgres de verdade, a política de verdade e a CLI FALSA (o mesmo adaptador de
 * produção, pelo transporte em processo). O que se prova:
 *
 *   INV-002  a política roda de novo na hora; o orçamento da Dreamina nunca passa do que ela aprovou (a estimativa da proposta);
 *   INV-003  o mesmo vídeo é a mesma operação (ids estáveis): a retomada adota o envio pelo mesmo `submitId`, sem pagar duas vezes;
 *   INV-010  o custo é o orçamento em créditos × o preço do crédito do dono, em micro-dólar inteiro, no `cost_ledger`;
 *   INV-011  orçamento acima do aprovado, sessão desconectada ou envio que não dá para conferir: nada roda de novo às cegas.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VideoProviderCatalog } from '../../src/creatives/video-providers';
import {
  fakeTransport,
  readFakeJournal,
  readFakeState,
} from '../../src/connectors/video/dreamina/fake/cli';
import { dreaminaIds } from '../../src/connectors/video/dreamina/ids';
import type { CliTransport } from '../../src/connectors/video/dreamina/writer-cli';
import { createExecutorDreamina } from '../../src/connectors/video/writer-access';
import { createX5Bench, licensed, type X5Bench } from './x5-support';

const LENGTH_S = 10;
const CREDITS = 185 * LENGTH_S;

let t: X5Bench;
let catalog: VideoProviderCatalog;
let price: number;
beforeEach(async () => {
  t = await createX5Bench();
  catalog = licensed(t.rig.catalog, 'dreamina');
  price = catalog.get('dreamina').credits?.usd_micros_per_credit as number;
});
afterEach(async () => {
  await t.close();
});

interface Dreamina {
  home: string;
  stateDir: string;
  executor: ReturnType<X5Bench['executor']>;
  journal(): { command: string; args: string[] }[];
  credits(): number | undefined;
}

async function dreamina(
  options: {
    env?: Record<string, string>;
    login?: boolean;
    wrap?: (t: CliTransport) => CliTransport;
  } = {},
): Promise<Dreamina> {
  const home = mkdtempSync(join(tmpdir(), 'x5-dreamina-'));
  const stateDir = join(home, 'state');
  const base = fakeTransport({
    DREAMINA_CANVAS_STATE_DIR: stateDir,
    DREAMINA_FAKE_APPROVE_MS: '0',
    ...options.env,
  });
  const made = createExecutorDreamina(
    { mode: 'fake', command: '/fake/main.fake-dreamina.js', home, stateDir, timeoutMs: 10_000 },
    { catalog, transport: options.wrap ? options.wrap(base) : base },
  );
  if (options.login !== false) {
    const start = await made.session.login(false);
    if (start.kind !== 'challenge') throw new Error('sem desafio');
    await made.session.wait(start.challenge, 5);
  }
  return {
    home,
    stateDir,
    executor: t.executor({ provider: t.provider, providers: [made.provider], catalog }),
    journal: () => readFakeJournal(stateDir),
    credits: () => readFakeState(stateDir).account?.credits,
  };
}

const approvedDreamina = () =>
  t.approved({
    provider: 'dreamina',
    lengthS: LENGTH_S,
    estimate: catalog.get('dreamina').price_per_second_usd_micros * LENGTH_S,
  });

describe('o X5 gera pela Dreamina', () => {
  it('orça, confirma com o teto aprovado, roda com o submitId estável, baixa e guarda; o custo é o orçamento em créditos', async () => {
    const d = await dreamina();
    const s = await approvedDreamina();
    expect(await t.finish(s.proposalId, d.executor)).toMatchObject({ kind: 'succeeded' });

    const creative = await t.creative(s.creativeId);
    expect(creative).toMatchObject({
      status: 'generated',
      provider_state: 'succeeded',
      cost: CREDITS * price,
    });
    expect(creative.provider_job_id).toMatch(/^dreamina:/);
    expect(await t.costs(s.creativeId)).toEqual([
      expect.objectContaining({
        provider: 'dreamina',
        kind: 'video',
        units: LENGTH_S,
        cost: CREDITS * price,
      }),
    ]);
    expect(t.media.putCount).toBe(1);
    // O teto confirmado é o aprovado em créditos; o envio usa o id derivado da referência do vídeo; a conta pagou UMA vez.
    const ids = dreaminaIds(s.clientRef, 0);
    const confirm = d.journal().find((c) => c.command === 'node confirm')?.args ?? [];
    expect(Number(confirm[confirm.indexOf('--credit-ceiling') + 1])).toBe(CREDITS);
    const run = d.journal().filter((c) => c.command === 'node run');
    expect(run).toHaveLength(1);
    expect(run[0]?.args[(run[0]?.args.indexOf('--submit-id') ?? 0) + 1]).toBe(ids.submitId);
    expect(d.credits()).toBe(20_000 - CREDITS);
    // A ação registra a reavaliação e termina com como desfazer (INV-002, INV-003); o Ledger conta o vídeo pronto.
    const action = await t.action(s.proposalId);
    expect(action).toMatchObject({
      status: 'succeeded',
      executor: 'X5',
      rollback: { kind: 'creative.discard' },
    });
    expect(await t.events('creative.ready', s.creativeId)).toHaveLength(1);
  });

  it('orçamento acima do aprovado: termina sem confirmar, sem rodar e sem gastar; a frase diz os dois valores', async () => {
    const d = await dreamina({ env: { DREAMINA_FAKE_QUOTE_PCT: '300' } });
    const s = await approvedDreamina();
    const outcome = await t.finish(s.proposalId, d.executor);
    const creative = await t.expectFailed(s, outcome, 'policy_changed');
    expect(creative.failure_message).toMatch(
      /^Dreamina orçou US\$ 13,88, acima do aprovado \(US\$ 4,63\); nada foi gerado nem cobrado\.$/,
    );
    expect(d.journal().map((c) => c.command)).not.toContain('node run');
    expect(await t.costs(s.creativeId)).toHaveLength(0);
    expect(d.credits()).toBe(20_000);
  });

  it('a Dreamina desconectada no executor: recusa sem gastar e manda conectar em Conexões', async () => {
    const d = await dreamina({ login: false });
    const s = await approvedDreamina();
    const creative = await t.expectFailed(
      s,
      await t.finish(s.proposalId, d.executor),
      'submit_refused',
    );
    expect(creative.failure_message).toBe(
      'A Dreamina não está conectada no executor; nada foi enviado nem cobrado. Conecte a conta em Conexões.',
    );
    expect(await t.costs(s.creativeId)).toHaveLength(0);
  });

  it('a resposta do envio se perdeu: a retomada adota a operação pelo MESMO submitId e não paga duas vezes', async () => {
    let lose = true;
    const d = await dreamina({
      wrap: (base) => async (args, options) => {
        const out = await base(args, options);
        if (lose && args.includes('run') && args.includes('node')) {
          lose = false;
          throw new Error('a conexão caiu depois do envio');
        }
        return out;
      },
    });
    const s = await approvedDreamina();
    await expect(d.executor.run(s.proposalId)).rejects.toThrow('a conexão caiu');
    expect((await t.creative(s.creativeId)).provider_state).toBe('submitting');
    // A retomada (a fila tenta de novo): consulta pelo mesmo id, acha e adota.
    expect(await t.finish(s.proposalId, d.executor)).toMatchObject({ kind: 'succeeded' });
    expect(d.journal().filter((c) => c.command === 'node run')).toHaveLength(1);
    expect(d.journal().map((c) => c.command)).toContain('operation status');
    expect(d.credits()).toBe(20_000 - CREDITS);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o envio pode ter saído e a consulta não sabe dizer: termina `submission_unknown`, sem reenviar (INV-011)', async () => {
    let lose = true;
    const d = await dreamina({
      env: { DREAMINA_FAKE_FAIL: 'operation status=cli.operation_identity_unknown' },
      wrap: (base) => async (args, options) => {
        const out = await base(args, options);
        if (lose && args.includes('run') && args.includes('node')) {
          lose = false;
          throw new Error('a conexão caiu depois do envio');
        }
        return out;
      },
    });
    const s = await approvedDreamina();
    await expect(d.executor.run(s.proposalId)).rejects.toThrow('a conexão caiu');
    const creative = await t.expectFailed(
      s,
      await t.finish(s.proposalId, d.executor),
      'submission_unknown',
    );
    expect(creative.failure_message).toMatch(/Para não pagar duas vezes, não reenviei/);
    expect(d.journal().filter((c) => c.command === 'node run')).toHaveLength(1);
  });

  it('um executor sem a Dreamina recusa o vídeo dela sem gastar, dizendo quem está configurado', async () => {
    const s = await approvedDreamina();
    const outcome = await t.executor({ catalog }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'provider_unavailable');
    expect(creative.failure_message).toBe(
      'O vídeo pede Dreamina, mas o executor está configurado para o provedor falso; nada foi enviado nem cobrado.',
    );
  });
});
