/**
 * Os desfechos que PARAM o fluxo antes de gastar mais (G-36): a decisão do A1 (REJECT, ASK_OWNER, KIT_ONLY) e o status do A3
 * (THIN_FACTS). Só TEST e OK seguem sozinhos. Nenhum dólar de IA vai para um produto que o analista recusou (INV-011), e o dono
 * recebe o motivo escrito pelo próprio passo. Também prova a gravação da categoria que o A1 identificou.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { describeOutcome, usd } from '../../src/orchestrator/outcome-text';
import {
  decideCompetitors,
  agentJobs,
  createRig,
  finishStep,
  lastStep,
  runOf,
  seedProduct,
  stageOf,
  startRun,
  stepsOf,
  submit,
  type Rig,
} from './rig';

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});
const open = async (): Promise<Rig> => (rig = await createRig());

describe('describeOutcome: o texto para o dono vem da própria saída do agente', () => {
  it('REJECT lista as bandeiras vermelhas e a nota', () => {
    const text = describeOutcome({
      agent: 'A1',
      label: 'REJECT',
      output: {
        total: 40,
        compliance_flags: [
          { flag: 'surveillance_positioning', severity: 'red', evidence: 'hidden camera' },
          { flag: 'duties_unknown', severity: 'amber', evidence: 'x' },
        ],
      },
    });
    expect(text).toBe('Bandeiras vermelhas: surveillance_positioning: hidden camera. Nota 40/100.');
    expect(describeOutcome({ agent: 'A1', label: 'REJECT', output: { total: 30 } })).toBe(
      'Nota abaixo do mínimo. Nota 30/100.',
    );
  });

  it('ASK_OWNER numera as perguntas abertas; sem perguntas, pede a decisão', () => {
    expect(
      describeOutcome({
        agent: 'A1',
        label: 'ASK_OWNER',
        output: { open_questions: ['Qual é o frete?', ' ', 'É DDP?'] },
      }),
    ).toBe('Perguntas: 1) Qual é o frete? 2) É DDP?');
    expect(describeOutcome({ agent: 'A1', label: 'ASK_OWNER', output: {} })).toBe(
      'O analista pede a sua decisão.',
    );
  });

  it('KIT_ONLY diz o piso de preço em dólares, sem ponto flutuante', () => {
    expect(
      describeOutcome({ agent: 'A1', label: 'KIT_ONLY', output: { price_floor_cents: 890 } }),
    ).toBe('Piso de preço: US$ 8,90. Defina o kit com outro produto antes de seguir.');
    expect(describeOutcome({ agent: 'A1', label: 'KIT_ONLY', output: {} })).toBe(
      'Defina o kit com outro produto antes de seguir.',
    );
    expect(usd(5)).toBe('US$ 0,05');
    expect(usd(2890)).toBe('US$ 28,90');
  });

  it('THIN_FACTS lista os fatos que faltam; o que não bloqueia não escreve nada', () => {
    expect(
      describeOutcome({
        agent: 'A3',
        label: 'THIN_FACTS',
        output: { facts_needed: ['Dimensões', 'Material'] },
      }),
    ).toBe('Fatos que faltam: Dimensões; Material.');
    expect(describeOutcome({ agent: 'A3', label: 'THIN_FACTS', output: {} })).toBe('');
    expect(describeOutcome({ agent: 'A1', label: 'TEST', output: {} })).toBe('');
    expect(describeOutcome({ agent: 'A5', label: 'BLOCK', output: {} })).toBe('');
    expect(describeOutcome({ agent: 'A1', label: 'REJECT', output: null })).toBe(
      'Nota abaixo do mínimo.',
    );
  });

  it('texto muito longo é cortado', () => {
    const out = describeOutcome({
      agent: 'A1',
      label: 'ASK_OWNER',
      output: { open_questions: ['x'.repeat(900)] },
    });
    expect(out.length).toBe(600);
    expect(out.endsWith('…')).toBe(true);
  });

  it('A5 BLOCK ou REWORK: os três primeiros problemas, com onde, a frase, a regra e o conserto (G-74)', () => {
    const issue = (location: string, quote: string, fix: string) => ({
      rule_id: 'C1-hype',
      location,
      quote,
      fix,
    });
    const text = describeOutcome({
      agent: 'A5',
      label: 'BLOCK',
      output: {
        issues: [
          issue('tags[1]', 'bestseller', 'Corrija-o na Shopify.'),
          issue('title', 'Best Selling', 'Troque o título.'),
          issue('vendor', 'Hot', 'Troque o fornecedor.'),
          issue('benefits/li[1]', 'the best', 'Reescreva.'),
        ],
      },
    });
    expect(text).toContain('Problemas: tags[1] "bestseller" (C1-hype): Corrija-o na Shopify.');
    expect(text).toContain('title "Best Selling"');
    expect(text).toContain('vendor "Hot"');
    expect(text).not.toContain('benefits/li[1]');
    expect(text).toContain('(e mais 1)');
    expect(
      describeOutcome({ agent: 'A5', label: 'REWORK', output: { issues: [issue('h1', '', 'x')] } }),
    ).toBe('Problemas: h1 (C1-hype): x');
    // PASS não para o fluxo: sem texto. Sem problemas na saída, também sem texto.
    expect(describeOutcome({ agent: 'A5', label: 'PASS', output: { issues: [] } })).toBe('');
    expect(describeOutcome({ agent: 'A5', label: 'BLOCK', output: {} })).toBe('');
  });
});

describe('a decisão do A1 ramifica o fluxo', () => {
  it('TEST segue para a pesquisa', async () => {
    const r = await open();
    const { runId } = await startRun(r);
    await finishStep(r, runId, { label: 'TEST' });
    expect(await lastStep(r, runId)).toMatchObject({ key: 'competitors', attempt: 1 });
    expect(await runOf(r, runId)).toMatchObject({ state: 'running', current_step: 'competitors' });
  });

  it.each([
    ['REJECT', 'decision_reject'],
    ['ASK_OWNER', 'decision_ask_owner'],
    ['KIT_ONLY', 'decision_kit_only'],
  ])(
    '%s para em BLOCKED (%s), não gasta mais IA e guarda o motivo do próprio passo',
    async (label, reason) => {
      const r = await open();
      const { runId, productId } = await startRun(r);
      await finishStep(r, runId, { label });
      expect(await runOf(r, runId)).toMatchObject({
        state: 'blocked',
        block_reason: reason,
      });
      expect(await stageOf(r, productId)).toBe('BLOCKED');
      const steps = await stepsOf(r, runId);
      expect(steps.map((s) => s.key)).toEqual(['intel']); // A2 a A5 nem nasceram
      expect(steps[0]?.outcome).toMatchObject({ label });
      expect((await agentJobs(r)).length).toBe(1);
    },
  );

  it('o motivo que o dono lê junta a razão do bloqueio e o texto do passo', async () => {
    const r = await open();
    const { runId } = await startRun(r);
    await finishStep(r, runId, { label: 'ASK_OWNER' });
    const { rows } = await r.admin.query<{ context: Record<string, unknown> }>(
      'SELECT context FROM workflow_runs WHERE id = $1',
      [runId],
    );
    const events = await r.admin.query<{ payload: { reason: string } }>(
      `SELECT payload FROM events WHERE type = 'product.stage.changed' AND subject_id = (
         SELECT subject_id FROM workflow_runs WHERE id = $1) ORDER BY seq DESC LIMIT 1`,
      [runId],
    );
    expect(rows).toHaveLength(1);
    const reason = events.rows[0]?.payload.reason ?? '';
    expect(reason).toContain('precisa da sua decisão');
    expect(reason).toContain('Perguntas: 1) Qual é o frete?');
  });

  it('uma decisão desconhecida (saída sem rótulo válido) não deixa o fluxo andar às cegas', async () => {
    const r = await open();
    const { runId } = await startRun(r);
    await finishStep(r, runId, { label: 'QUEM_SABE' });
    expect(await runOf(r, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'missing_verdict',
    });
    expect((await stepsOf(r, runId)).map((s) => s.key)).toEqual(['intel']);
  });

  it('o dono manda repetir depois de ASK_OWNER: o A1 roda de novo (tentativa 2) e TEST segue', async () => {
    const r = await open();
    const { runId, productId } = await startRun(r);
    await finishStep(r, runId, { label: 'ASK_OWNER' });
    expect(await runOf(r, runId)).toMatchObject({ state: 'blocked' });

    const { emit } = await import('../../src/ledger/emit');
    const { loadEvent } = await import('../../src/ledger/event-job');
    const sent = await emit(r.api, {
      type: 'run.control_requested',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: { runId, command: 'retry', note: 'confirmei o frete' },
    });
    await r.orchestrator.handleEvent(await loadEvent(r.pool, sent.id));
    expect(await lastStep(r, runId)).toMatchObject({ key: 'intel', attempt: 2 });
    await finishStep(r, runId, { label: 'TEST' });
    expect(await lastStep(r, runId)).toMatchObject({ key: 'competitors' });
  });
});

describe('o status da copy (A3) ramifica o fluxo', () => {
  it('OK segue para a página; THIN_FACTS para em BLOCKED com os fatos que faltam', async () => {
    const r = await open();
    const ok = await startRun(r);
    await finishStep(r, ok.runId, {}); // A1: TEST
    await finishStep(r, ok.runId, {}); // A2 lista
    await decideCompetitors(r, ok.runId); // o dono marca os concorrentes (D-20)
    await finishStep(r, ok.runId, {}); // A2 extrai
    await finishStep(r, ok.runId, { label: 'OK' }); // A3
    expect(await lastStep(r, ok.runId)).toMatchObject({ key: 'page' });

    const thin = await startRun(r);
    await finishStep(r, thin.runId, {}); // intel
    await finishStep(r, thin.runId, {}); // competitors (lista)
    await decideCompetitors(r, thin.runId); // o dono marca os concorrentes (D-20)
    await finishStep(r, thin.runId, {}); // research (extrai os marcados)
    await finishStep(r, thin.runId, { label: 'THIN_FACTS' });
    expect(await runOf(r, thin.runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'thin_facts',
    });
    expect((await stepsOf(r, thin.runId)).map((s) => s.key)).toEqual([
      'intel',
      'competitors',
      'approve_competitors',
      'research',
      'copy',
    ]);
    expect((await stepsOf(r, thin.runId))[4]?.outcome).toMatchObject({
      label: 'THIN_FACTS',
      message: 'Fatos que faltam: Dimensões confirmadas.',
    });
  });
});

describe('a categoria que o A1 identificou vai para o produto', () => {
  const categoryOf = async (r: Rig, productId: string): Promise<string | null> =>
    (
      await r.admin.query<{ category: string | null }>(
        'SELECT category FROM products WHERE id = $1',
        [productId],
      )
    ).rows[0]?.category ?? null;

  it('grava quando o produto não tem categoria, e só então', async () => {
    const r = await open();
    const { runId, productId } = await startRun(r);
    expect(await categoryOf(r, productId)).toBeNull();
    await finishStep(r, runId, { category: 'kitchen' });
    expect(await categoryOf(r, productId)).toBe('kitchen');
  });

  it('a categoria que o dono preencheu no envio não é trocada', async () => {
    const r = await open();
    const productId = await seedProduct(r);
    await r.api.query(`UPDATE products SET category = 'beauty-personal-care' WHERE id = $1`, [
      productId,
    ]);
    const started = await r.orchestrator.startFromEvent(await submit(r, productId));
    if (!started.started) throw new Error('não iniciou');
    await finishStep(r, started.runId, { category: 'kitchen' });
    expect(await categoryOf(r, productId)).toBe('beauty-personal-care');
  });

  it('"uncategorized" e categoria vazia não são categoria', async () => {
    const r = await open();
    const a = await startRun(r);
    await finishStep(r, a.runId, { category: 'uncategorized' });
    expect(await categoryOf(r, a.productId)).toBeNull();
    const b = await startRun(r);
    await finishStep(r, b.runId, { category: '  ' });
    expect(await categoryOf(r, b.productId)).toBeNull();
  });
});
