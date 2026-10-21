/**
 * A rodada em lote do M2 em MODO FALSO: a forma do T-214 ("10 produtos do catálogo em rascunho", ROADMAP) sem o modelo real.
 * Dez produtos entram pelo Product Engine inteiro (orquestrador de verdade, runtime de agentes de verdade, roteiros A1 a A5,
 * Postgres 17 real) e se mede o que o critério do marco mede, na parte que a máquina prova sozinha:
 *   · os que o Analista deixa seguir chegam ao Auditor e ≥ 90% saem com PASS em até 2 rodadas;
 *   · nenhuma frase de copy sem fato (INV-020), nenhum FACT sem evidência;
 *   · os que o Analista para (REJECT, KIT_ONLY, ASK_OWNER) param antes de gastar com o resto (INV-011);
 *   · NADA foi publicado nem executado (INV-002: o executor é do M3) e todo custo está no livro-razão, em inteiros (INV-010).
 * O que esta rodada NÃO prova, e continua portão do dono (T-214): a qualidade do texto com um modelo de verdade, a nota do
 * avaliador (§15.3) e os "menos de 10 minutos seus por produto".
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRig, runOf, stageOf, stepsOf, type Rig } from '../orchestrator/rig';
import { SUPPLIER, pipelineFor } from './support';

let rig: Rig;
let { drive, submitRack, rows } = {} as ReturnType<typeof pipelineFor>;

beforeAll(async () => {
  rig = await createRig();
  ({ drive, submitRack, rows } = pipelineFor(rig));
});
afterAll(async () => {
  await rig.close();
});

interface Entry {
  label: string;
  productId: string;
  runId: string;
  /** Como o Analista deve tratar: segue para a página ou para o fluxo no próprio A1. */
  expected: 'writes' | 'stops';
}

const batch: Entry[] = [];

describe('a rodada de dez produtos', () => {
  beforeAll(async () => {
    const plan: { label: string; notes?: string; url: string; cost?: number; stops?: boolean }[] = [
      ...Array.from({ length: 6 }, (_, i) => ({
        label: `rack-${i + 1}`,
        url: `${SUPPLIER}/fridge-rack?lote=${i + 1}`,
      })),
      // Duas páginas que o Auditor devolve uma vez (o redator erra um número) e aprova na segunda rodada.
      { label: 'rack-rework-1', notes: 'fake:rework', url: `${SUPPLIER}/fridge-rack?lote=r1` },
      { label: 'rack-rework-2', notes: 'fake:rework', url: `${SUPPLIER}/fridge-rack?lote=r2` },
      // Dois que o Analista não deixa seguir: vigilância velada (REJECT) e piso de preço baixo (KIT_ONLY).
      { label: 'camera', url: `${SUPPLIER}/spy-camera`, stops: true },
      { label: 'escova', url: `${SUPPLIER}/lint-brush`, cost: 180, stops: true },
    ];
    for (const item of plan) {
      const { productId, runId } = await submitRack(item.notes ?? '', {
        sourceUrl: item.url,
        title: item.label,
        ...(item.cost === undefined ? {} : { unitCostCents: item.cost }),
      });
      batch.push({
        label: item.label,
        productId,
        runId,
        expected: item.stops ? 'stops' : 'writes',
      });
    }
    for (const entry of batch) await drive(entry.runId);
  }, 120_000);

  it('os oito que seguem chegam à proposta de publicar com o Auditor PASS em até duas rodadas (≥ 90%)', async () => {
    const writers = batch.filter((e) => e.expected === 'writes');
    const outcomes = await Promise.all(
      writers.map(async (entry) => {
        const audits = (await stepsOf(rig, entry.runId)).filter((s) => s.key === 'audit');
        const verdicts = audits.map((a) => (a.outcome as { verdict?: string } | null)?.verdict);
        return { entry, rounds: audits.length, verdicts, passed: verdicts.at(-1) === 'PASS' };
      }),
    );
    const withinTwo = outcomes.filter((o) => o.passed && o.rounds <= 2);
    expect(withinTwo.length / writers.length).toBeGreaterThanOrEqual(0.9);
    // Nos de reescrita, a primeira rodada foi devolvida e a segunda aprovada.
    for (const label of ['rack-rework-1', 'rack-rework-2']) {
      const found = outcomes.find((o) => o.entry.label === label);
      expect(found?.verdicts, label).toEqual(['REWORK', 'PASS']);
    }
    for (const o of outcomes.filter((x) => !x.entry.label.includes('rework'))) {
      expect(o.verdicts, o.entry.label).toEqual(['PASS']);
    }
    for (const { entry } of outcomes) {
      expect(await runOf(rig, entry.runId)).toMatchObject({
        state: 'waiting',
        current_step: 'publish',
      });
      expect(await stageOf(rig, entry.productId)).toBe('STAGED');
    }
  });

  it('os dois que o Analista não deixa seguir param no primeiro passo, sem gastar com pesquisa, texto nem página', async () => {
    for (const entry of batch.filter((e) => e.expected === 'stops')) {
      expect(
        (await stepsOf(rig, entry.runId)).map((s) => s.key),
        entry.label,
      ).toEqual(['intel']);
      expect((await runOf(rig, entry.runId)).state, entry.label).toBe('blocked');
    }
  });

  it('INV-020 · nenhuma frase de copy sem fato e nenhum FACT sem evidência, no lote inteiro', async () => {
    const [claims] = await rows<{ without_fact: string; total: string }>(
      `SELECT count(*) FILTER (WHERE cardinality(fact_ids) = 0)::text AS without_fact, count(*)::text AS total
         FROM copy_claims`,
    );
    expect(Number(claims?.total)).toBeGreaterThan(50); // dez textos de verdade, não um lote vazio
    expect(claims?.without_fact).toBe('0');
    const [bare] = await rows<{ n: string }>(
      `SELECT count(*)::text AS n FROM product_facts WHERE class = 'FACT' AND evidence_id IS NULL AND verified_by IS NULL`,
    );
    expect(bare?.n).toBe('0');
  });

  it('todas as tarefas rodaram em modo falso (sem sessão do modelo), tiveram custo em inteiros e estão no livro-razão', async () => {
    const [tasks] = await rows<{ n: string; real: string; unfinished: string }>(
      `SELECT count(*)::text AS n,
              count(*) FILTER (WHERE sdk_session_id IS NOT NULL)::text AS real,
              count(*) FILTER (WHERE status = 'running')::text AS unfinished
         FROM agent_tasks`,
    );
    expect(Number(tasks?.n)).toBeGreaterThan(40);
    expect(tasks?.real).toBe('0'); // nenhum modelo real foi chamado
    expect(tasks?.unfinished).toBe('0');
    const [money] = await rows<{ tasks: string; ledger: string }>(
      `SELECT (SELECT coalesce(sum(cost_usd_micros), 0) FROM agent_tasks)::text AS tasks,
              (SELECT coalesce(sum(cost_usd_micros), 0) FROM cost_ledger)::text AS ledger`,
    );
    expect(money?.tasks).toBe(money?.ledger); // INV-010: o que a tarefa gastou é o que o livro-razão registra
    expect(Number.isInteger(Number(money?.ledger))).toBe(true);
  });

  it('INV-002 · nada foi publicado nem executado: as propostas esperam a política e nenhuma ação existe', async () => {
    const proposals = await rows<{ status: string; action_type: string }>(
      `SELECT status, action_type FROM proposals`,
    );
    // A porta dos concorrentes (D-20) abre um cartão por produto e a bancada o aprova; as de publicar são uma por página pronta.
    const publish = proposals.filter((p) => p.action_type === 'shopify.publish_page');
    expect(publish).toHaveLength(8);
    expect(publish.every((p) => p.status === 'pending_policy')).toBe(true);
    expect(
      proposals
        .filter((p) => p.action_type === 'research.approve_competitors')
        .every((p) => p.status === 'approved'),
    ).toBe(true);
    const [acted] = await rows<{ n: string }>(
      `SELECT count(*)::text AS n FROM events WHERE type LIKE 'action.%' OR type = 'page.published'`,
    );
    expect(acted?.n).toBe('0');
  });
});
