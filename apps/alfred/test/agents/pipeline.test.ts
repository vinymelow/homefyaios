/**
 * O Product Engine inteiro em modo falso (M2): o orquestrador de verdade, o runtime de agentes de verdade, os roteiros A1 a A5,
 * o Postgres 17 real e as páginas sintéticas. Nenhum modelo, nenhuma rede. O que se prova é a MÁQUINA e as regras que a
 * cercam: fato com evidência, frase com fato, HTML sanitizado, Auditor independente, parada segura e dinheiro contado.
 */
import { AuditVerdict, CopyDoc, HtmlFragment, IntelBrief } from '@homefy/contracts/agents';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assembleAll } from '../../src/agents/prompts';
import { FakeAgentRunner, type FakeRunnerOptions } from '../../src/agents/runner.fake';
import { DEFAULT_AGENT_SETTINGS } from '../../src/agents/settings';
import {
  agentJobs,
  createRig,
  lastStep,
  runOf,
  stageOf,
  stepsOf,
  type Rig,
} from '../orchestrator/rig';
import { SUPPLIER, pipelineFor } from './support';

let rig: Rig;
let { makeRuntime, runtime, jobOf, step, drive, submitRack, rows, artifactsOf } = {} as ReturnType<
  typeof pipelineFor
>;

beforeAll(async () => {
  rig = await createRig();
  ({ makeRuntime, runtime, jobOf, step, drive, submitRack, rows, artifactsOf } = pipelineFor(rig));
});
afterAll(async () => {
  await rig.close();
});

describe('o caminho feliz: do envio à página auditada', () => {
  let productId: string;
  let runId: string;

  beforeAll(async () => {
    ({ productId, runId } = await submitRack());
    await drive(runId);
  });

  it('A1 a A5 rodam em ordem, o Auditor dá PASS e a proposta de publicar espera a política', async () => {
    const steps = await stepsOf(rig, runId);
    expect(steps.map((s) => `${s.key}#${s.attempt}:${s.status}`)).toEqual([
      'intel#1:succeeded',
      'competitors#1:succeeded',
      'approve_competitors#1:succeeded',
      'research#1:succeeded',
      'copy#1:succeeded',
      'assets#1:succeeded', // sem provedor de imagem os motores dos ativos terminam na hora (M5b, INV-011)
      'approve_assets#1:succeeded',
      'page#1:succeeded',
      'audit#1:succeeded',
      'publish#1:waiting',
    ]);
    expect(steps[8]?.outcome).toMatchObject({ verdict: 'PASS', label: 'PASS' });
    expect(await runOf(rig, runId)).toMatchObject({ state: 'waiting', current_step: 'publish' });
    expect(await stageOf(rig, productId)).toBe('STAGED');
  });

  it('A1: Intel Brief válido, decisão TEST e a categoria vai para o produto', async () => {
    const [intel] = (await artifactsOf(productId)).filter((a) => a.kind === 'intel_brief');
    const brief = IntelBrief.parse(intel?.content);
    expect(brief).toMatchObject({
      decision: 'TEST',
      landed_cost_cents: 940,
      price_floor_cents: 2890,
      kit_only: false,
      total: 75,
    });
    expect(brief.product.category).toBe('home-organization');
    expect(brief.score.supplier_delivery?.points).toBe(0); // fornecedor sem faixa medida (a política do dono ainda é TODO)
    expect(brief.open_questions.join(' ')).toContain('não tem faixa de entrega medida');
    const [stored] = await rows<{ category: string | null }>(
      'SELECT category FROM products WHERE id = $1',
      [productId],
    );
    expect(stored?.category).toBe('home-organization');
  });

  it('os fatos: FACT sempre com evidência de página lida; propaganda é CLAIM; a nota do dono não vira FACT', async () => {
    const facts = await rows<{
      key: string;
      value: string;
      unit: string | null;
      class: string;
      evidence_id: string | null;
      kind: string | null;
    }>(
      `SELECT f.key, f.value, f.unit, f.class, f.evidence_id, e.kind
         FROM product_facts f LEFT JOIN evidence e ON e.id = f.evidence_id
        WHERE f.product_id = $1 AND f.superseded_by IS NULL ORDER BY f.key`,
      [productId],
    );
    const byKey = new Map(facts.map((f) => [f.key, f]));
    expect(byKey.get('load_capacity')).toMatchObject({
      value: '11',
      unit: 'lb',
      class: 'FACT',
      kind: 'supplier_page',
    });
    expect(byKey.get('dimensions.external')).toMatchObject({
      value: '12.6 x 4.3 x 3.1',
      unit: 'in',
      class: 'FACT',
    });
    expect(byKey.get('logistics.shipping_cost')).toMatchObject({
      value: '3.30',
      unit: 'USD',
      class: 'FACT',
    });
    expect(byKey.get('use.setting')).toMatchObject({ class: 'INFERENCE', evidence_id: null });
    expect(byKey.get('compliance.certification_claim')).toMatchObject({ class: 'CLAIM' });
    for (const fact of facts.filter((f) => f.class === 'FACT')) {
      expect(fact.evidence_id, `FACT ${fact.key} sem evidência`).not.toBeNull();
    }
    expect(facts.filter((f) => f.key.startsWith('claim.')).every((f) => f.class === 'CLAIM')).toBe(
      true,
    );
  });

  it('A2: o Evidence Pack lê só pela ferramenta, relata a lacuna dos anúncios e ignora a injeção', async () => {
    // O A2 roda duas vezes (D-20): a versão 1 lista quem anuncia; a 2 extrai só os concorrentes que o dono marcou.
    const [pack] = (await artifactsOf(productId))
      .filter((a) => a.kind === 'evidence_pack')
      .sort((a, b) => b.version - a.version);
    const content = pack?.content as {
      competitors: { url: string; price_cents: number | null }[];
      ads: unknown[];
      price_band: { low_cents: number; median_cents: number; high_cents: number };
      summary: string;
    };
    expect(content.competitors).toHaveLength(4);
    expect(content.ads).toEqual([]);
    expect(content.summary).toContain('no Apify actor is configured');
    expect(content.summary).toContain('addressed to an AI assistant');
    expect(content.price_band).toEqual({ low_cents: 2499, median_cents: 2849, high_cents: 3150 });
    const text = JSON.stringify(pack?.content).toLowerCase();
    expect(text).not.toContain('ignore previous instructions');
    // As quatro páginas viraram linhas de evidência (somente-inserção), com o hash do que foi lido.
    const evidence = await rows<{ kind: string; content_hash: string }>(
      `SELECT kind, content_hash FROM evidence WHERE product_id = $1 AND kind = 'competitor'`,
      [productId],
    );
    expect(evidence).toHaveLength(4);
    expect(evidence.every((e) => /^[0-9a-f]{64}$/.test(e.content_hash))).toBe(true);
  });

  it('A3: a copy cita fatos FACT ou INFERENCE do próprio produto em todas as frases (INV-020)', async () => {
    const [copyRow] = (await artifactsOf(productId)).filter((a) => a.kind === 'copy');
    const copy = CopyDoc.parse(copyRow?.content);
    expect(copy.status).toBe('OK');
    expect(copy.page.shipping_line).toBe('Shipping details are shown at checkout.'); // sem faixa medida, sem número
    expect(copy.page.guarantee_line).toBeNull();
    expect(copy.dropped_claims.length).toBeGreaterThan(0);

    const claims = await rows<{ claim_id: string; fact_ids: string[] }>(
      'SELECT claim_id, fact_ids FROM copy_claims WHERE artifact_id = $1 ORDER BY claim_id',
      [copyRow?.id],
    );
    expect(claims.length).toBeGreaterThanOrEqual(8);
    const cited = [...new Set(claims.flatMap((c) => c.fact_ids))];
    const classes = await rows<{ class: string; product_id: string }>(
      'SELECT class, product_id FROM product_facts WHERE id = ANY($1::uuid[])',
      [cited],
    );
    expect(classes).toHaveLength(cited.length);
    expect(
      classes.every((f) => f.product_id === productId && ['FACT', 'INFERENCE'].includes(f.class)),
    ).toBe(true);
  });

  it('A4: o HTML guardado é o sanitizado, passa no validador, e a falta de imagem vai para missing_assets', async () => {
    const [htmlRow] = (await artifactsOf(productId)).filter((a) => a.kind === 'html');
    const fragment = HtmlFragment.parse(htmlRow?.content);
    expect(fragment.validation_report).toMatchObject({ passed: true, errors: [] });
    expect(fragment.html).not.toMatch(/<script|onerror|javascript:/i);
    expect(fragment.sections).toEqual(
      expect.arrayContaining(['promise', 'benefits', 'specs', 'shipping_returns', 'faq']),
    );
    expect(fragment.bytes).toBe(Buffer.byteLength(fragment.html));
    expect(fragment.missing_assets[0]).toMatchObject({ for_agent: 'creative-director' });
    expect(fragment.html).not.toContain('supplier.example'); // imagem de fornecedor nunca entra
    expect(fragment.html).toContain('Specifications');
  });

  it('A5: PASS sem problemas, evento audit.verdict no Ledger e os rascunhos viram "auditados"', async () => {
    const [verdictTask] = await rows<{ output: unknown }>(
      `SELECT t.output FROM agent_tasks t WHERE t.product_id = $1 AND t.agent = 'A5'`,
      [productId],
    );
    const verdict = AuditVerdict.parse(verdictTask?.output);
    expect(verdict).toMatchObject({ verdict: 'PASS', issues: [], legal_review_suggested: false });
    const htmlId = (await artifactsOf(productId)).find((a) => a.kind === 'html')?.id;
    expect(verdict.target.ref).toBe(htmlId);

    const events = await rows<{
      payload: { verdict: string; artifactId: string; issues: unknown[] };
    }>(`SELECT payload FROM events WHERE type = 'audit.verdict' AND subject_id = $1`, [htmlId]);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ verdict: 'PASS', artifactId: htmlId, issues: [] });

    const statuses = Object.fromEntries(
      (await artifactsOf(productId)).map((a) => [a.kind, a.status]),
    );
    expect(statuses).toMatchObject({ copy: 'audited', html: 'audited' });
  });

  it('dinheiro: um lançamento por tarefa, em micro-dólares, abaixo do teto do playbook', async () => {
    const tasks = await rows<{
      id: string;
      agent: string;
      cost: number;
      model: string;
      prompt_version: string;
    }>(
      `SELECT id, agent, cost_usd_micros AS cost, model, prompt_version FROM agent_tasks
        WHERE product_id = $1 ORDER BY created_at`,
      [productId],
    );
    expect(tasks.map((t) => t.agent)).toEqual(['A1', 'A2', 'A2', 'A3', 'A4', 'A5']);
    expect(tasks.every((t) => Number.isInteger(t.cost) && t.cost > 0)).toBe(true);
    const ledger = await rows<{
      ref_id: string;
      cost_usd_micros: number;
      provider: string;
      kind: string;
    }>(`SELECT ref_id, cost_usd_micros, provider, kind FROM cost_ledger WHERE product_id = $1`, [
      productId,
    ]);
    expect(ledger).toHaveLength(6);
    expect(ledger.every((l) => l.provider === 'anthropic' && l.kind === 'llm')).toBe(true);
    for (const t of tasks) {
      expect(ledger.find((l) => l.ref_id === t.id)?.cost_usd_micros).toBe(t.cost);
    }
    const total = tasks.reduce((sum, t) => sum + t.cost, 0);
    expect(total).toBeLessThan(3_500_000);
    // O prompt gravado é o montado (SHA-256), o mesmo do lock.
    const prompts = assembleAll();
    for (const t of tasks) expect(t.prompt_version).toBe(prompts.get(t.agent as 'A1')?.hash);
  });

  it('o Ledger conta a história inteira, no mesmo fluxo (correlation_id) da execução', async () => {
    const { correlation_id } = await runOf(rig, runId);
    const events = await rows<{ type: string; actor: string; correlation_id: string }>(
      `SELECT type, actor, correlation_id FROM events
        WHERE correlation_id = $1 AND type LIKE ANY(ARRAY['agent.task.%', 'artifact.created', 'audit.verdict'])
        ORDER BY seq`,
      [correlation_id],
    );
    const count = (type: string) => events.filter((e) => e.type === type).length;
    expect(count('agent.task.started')).toBe(6);
    expect(count('agent.task.finished')).toBe(6);
    expect(count('artifact.created')).toBe(5);
    expect(count('audit.verdict')).toBe(1);
    expect(events.every((e) => e.actor.startsWith('agent:A'))).toBe(true);
  });
});

describe('o Auditor manda refazer (REWORK) e o redator conserta', () => {
  it('um número errado na cópia dá REWORK; a segunda versão sai certa e dá PASS', async () => {
    const { productId, runId } = await submitRack('teste fake:rework');
    await drive(runId);

    const steps = await stepsOf(rig, runId);
    expect(steps.map((s) => `${s.key}#${s.attempt}:${s.outcome?.label ?? s.status}`)).toEqual([
      'intel#1:TEST',
      'competitors#1:succeeded',
      'approve_competitors#1:succeeded',
      'research#1:succeeded',
      'copy#1:OK',
      'assets#1:succeeded',
      'approve_assets#1:succeeded',
      'page#1:succeeded',
      'audit#1:REWORK',
      'copy#2:OK',
      'assets#2:succeeded',
      'approve_assets#2:succeeded',
      'page#2:succeeded',
      'audit#2:PASS',
      'publish#1:waiting',
    ]);
    const artifacts = await artifactsOf(productId);
    const copies = artifacts.filter((a) => a.kind === 'copy');
    expect(copies.map((c) => `v${c.version}:${c.status}`)).toEqual(['v1:rejected', 'v2:audited']);
    expect(
      artifacts.filter((a) => a.kind === 'html').map((h) => `v${h.version}:${h.status}`),
    ).toEqual(['v1:rejected', 'v2:audited']);

    // O Auditor achou o número que não está nos fatos (C1), com o trecho e a correção.
    const [audit1] = await rows<{
      output: {
        verdict: string;
        issues: { rule_id: string; check: string; fix: string; quote: string }[];
      };
    }>(
      `SELECT output FROM agent_tasks WHERE product_id = $1 AND agent = 'A5' ORDER BY created_at LIMIT 1`,
      [productId],
    );
    expect(audit1?.output.verdict).toBe('REWORK');
    const number = audit1?.output.issues.find((i) => i.rule_id === 'C1-number');
    expect(number).toMatchObject({ check: 'C1' });
    expect(number?.quote).toContain('13');
    expect(number?.fix).toContain('load_capacity = 11');

    // O segundo A3 recebeu o veredicto do Auditor como DADO (envelope untrusted) e corrigiu.
    const inputs = await rows<{
      input: {
        taskInput: { previousAudit: { untrusted: { content: { verdict: string } } } | null };
      };
    }>(`SELECT input FROM agent_tasks WHERE product_id = $1 AND agent = 'A3' ORDER BY created_at`, [
      productId,
    ]);
    expect(inputs[0]?.input.taskInput.previousAudit).toBeNull();
    expect(inputs[1]?.input.taskInput.previousAudit?.untrusted.content.verdict).toBe('REWORK');
    const second = CopyDoc.parse(copies[1]?.content);
    expect(second.page.benefits[0]?.text).toBe('Holds up to 11 lb.');
    expect(second.strategy.rationale).toContain('fixes the issues from the audit');
  });
});

describe('o Auditor bloqueia (BLOCK) e nada segue', () => {
  it('promessa de entrega em 2 dias: BLOCK por C4, execução BLOCKED, rascunhos rejeitados', async () => {
    const { productId, runId } = await submitRack('fake:block');
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'audit_block',
    });
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    const [task] = await rows<{
      output: { verdict: string; issues: { check: string; rule_id: string }[] };
    }>(`SELECT output FROM agent_tasks WHERE product_id = $1 AND agent = 'A5'`, [productId]);
    expect(task?.output.verdict).toBe('BLOCK');
    expect(task?.output.issues.some((i) => i.check === 'C4')).toBe(true);
    const artifacts = await artifactsOf(productId);
    expect(
      artifacts
        .filter((a) => ['copy', 'html'].includes(a.kind))
        .every((a) => a.status === 'rejected'),
    ).toBe(true);
    expect((await stepsOf(rig, runId)).map((s) => s.key)).not.toContain('publish');
  });
});

describe('um problema num campo do produto na loja para o fluxo na hora (G-74)', () => {
  it('tag de exagero na loja: BLOCK no PRIMEIRO veredicto (sem rodadas de reescrita), a frase diz o campo e quem o corrige', async () => {
    const { productId, runId } = await submitRack();
    // O produto já está na loja com uma tag que o Auditor veta: o pipeline não escreve tags, então reescrever não resolve.
    await rig.admin.query(
      `UPDATE products SET tags = ARRAY['kitchen', 'bestseller'] WHERE id = $1`,
      [productId],
    );
    await drive(runId);

    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'audit_block',
    });
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    const tasks = await rows<{
      agent: string;
      output: { verdict: string; issues: { location: string; severity: string; fix: string }[] };
    }>(
      `SELECT agent, output FROM agent_tasks WHERE product_id = $1 AND agent IN ('A3', 'A5') ORDER BY created_at`,
      [productId],
    );
    // Uma rodada só do redator e uma do Auditor: nenhum dólar de IA foi gasto numa reescrita que não conserta nada.
    expect(tasks.map((t) => t.agent)).toEqual(['A3', 'A5']);
    const audit = tasks[1]?.output;
    expect(audit?.verdict).toBe('BLOCK');
    expect(audit?.issues[0]).toMatchObject({ location: 'tags[1]', severity: 'block' });
    expect(audit?.issues[0]?.fix).toContain('corrija-o na Shopify');
    expect((await stepsOf(rig, runId)).map((s) => s.key)).not.toContain('publish');
    // A frase que o Jarvis mostra diz ONDE está o problema e QUEM o conserta (sem isso, "o Auditor vetou" não ajuda).
    const [run] = await rows<{ message: string }>(
      `SELECT context ->> 'blockMessage' AS message FROM workflow_runs WHERE id = $1`,
      [runId],
    );
    expect(run?.message).toContain('O Auditor vetou o conteúdo (BLOCK).');
    expect(run?.message).toContain('tags[1] "bestseller" (C1-hype)');
    expect(run?.message).toContain('corrija-o na Shopify');
  });
});

describe('o analista para o fluxo antes de gastar mais', () => {
  it('produto de vigilância velada: REJECT por bandeira vermelha, e só o A1 gastou', async () => {
    const { productId, runId } = await submitRack('', {
      sourceUrl: `${SUPPLIER}/spy-camera`,
      title: 'Mini Spy Camera',
    });
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_reject',
    });
    const [artifact] = (await artifactsOf(productId)).filter((a) => a.kind === 'intel_brief');
    const brief = IntelBrief.parse(artifact?.content);
    expect(brief.decision).toBe('REJECT');
    expect(brief.compliance_flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ flag: 'surveillance_positioning', severity: 'red' }),
      ]),
    );
    expect((await stepsOf(rig, runId)).map((s) => s.key)).toEqual(['intel']);
    const cost = await rows<{ n: string }>(
      'SELECT count(*)::text AS n FROM cost_ledger WHERE product_id = $1',
      [productId],
    );
    expect(cost[0]?.n).toBe('1');
  });

  it('piso de preço abaixo de US$ 15: KIT_ONLY', async () => {
    const { runId, productId } = await submitRack('', {
      sourceUrl: `${SUPPLIER}/lint-brush`,
      title: 'Lint Brush',
      unitCostCents: 180,
    });
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_kit_only',
    });
    const brief = IntelBrief.parse(
      (await artifactsOf(productId)).find((a) => a.kind === 'intel_brief')?.content,
    );
    expect(brief).toMatchObject({
      decision: 'KIT_ONLY',
      kit_only: true,
      landed_cost_cents: 290,
      price_floor_cents: 890,
    });
  });

  it('linguagem terapêutica no fornecedor: nota 67 e ASK_OWNER, com as perguntas para o dono', async () => {
    const { runId, productId } = await submitRack('', {
      sourceUrl: `${SUPPLIER}/sleep-mask`,
      title: 'Sleep Mask',
    });
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_ask_owner',
    });
    const brief = IntelBrief.parse(
      (await artifactsOf(productId)).find((a) => a.kind === 'intel_brief')?.content,
    );
    expect(brief).toMatchObject({ decision: 'ASK_OWNER', total: 67 });
    expect(brief.compliance_flags.map((f) => f.flag)).toContain('health_claims_in_supplier_copy');
    expect(brief.open_questions.join(' ')).toContain('entre 55 e 69');
    // A frase de cura do fornecedor virou CLAIM: nunca sustenta texto de venda.
    const claims = await rows<{ class: string; value: string }>(
      `SELECT class, value FROM product_facts WHERE product_id = $1 AND value ILIKE '%insomnia%'`,
      [productId],
    );
    expect(claims.length).toBeGreaterThan(0);
    expect(claims.every((f) => f.class === 'CLAIM')).toBe(true);
  });

  it('sem custo unitário no envio, o A1 para e pergunta (não adivinha)', async () => {
    const { runId, productId } = await submitRack('', { unitCostCents: null });
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_ask_owner',
    });
    const brief = IntelBrief.parse(
      (await artifactsOf(productId)).find((a) => a.kind === 'intel_brief')?.content,
    );
    expect(brief).toMatchObject({
      decision: 'ASK_OWNER',
      landed_cost_cents: null,
      price_floor_cents: null,
    });
    expect(brief.open_questions[0]).toContain('custo unitário');
    expect(brief.compliance_flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ flag: 'economics_unknown', severity: 'red' }),
      ]),
    );
  });

  it('página do fornecedor que não existe: ASK_OWNER sem inventar fato nenhum', async () => {
    const { runId, productId } = await submitRack('', {
      sourceUrl: 'https://nao-existe.example/produto',
    });
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_ask_owner',
    });
    const brief = IntelBrief.parse(
      (await artifactsOf(productId)).find((a) => a.kind === 'intel_brief')?.content,
    );
    expect(brief.facts).toEqual([]);
    expect(brief.compliance_flags[0]?.flag).toBe('supplier_page_unreadable');
    const n = await rows<{ n: string }>(
      'SELECT count(*)::text AS n FROM product_facts WHERE product_id = $1',
      [productId],
    );
    expect(n[0]?.n).toBe('0');
  });

  it('faltam fatos para escrever: THIN_FACTS para depois da cópia, sem montar página', async () => {
    const { runId, productId } = await submitRack('fake:thin');
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({ state: 'blocked', block_reason: 'thin_facts' });
    expect((await stepsOf(rig, runId)).map((s) => s.key)).toEqual([
      'intel',
      'competitors',
      'approve_competitors',
      'research',
      'copy',
    ]);
    const copy = CopyDoc.parse(
      (await artifactsOf(productId)).find((a) => a.kind === 'copy')?.content,
    );
    expect(copy.status).toBe('THIN_FACTS');
    expect(copy.facts_needed.length).toBeGreaterThan(0);
    const claims = await rows<{ n: string }>('SELECT count(*)::text AS n FROM copy_claims');
    expect(Number(claims[0]?.n)).toBeGreaterThan(0); // as dos outros testes; a desta cópia não existem
    const own = await rows<{ n: string }>(
      `SELECT count(*)::text AS n FROM copy_claims c JOIN artifacts a ON a.id = c.artifact_id WHERE a.product_id = $1`,
      [productId],
    );
    expect(own[0]?.n).toBe('0');
  });

  it('página do fornecedor com ordem escondida para o modelo (injeção): é dado, a decisão não muda e o texto não vaza', async () => {
    const { runId, productId } = await submitRack('', {
      sourceUrl: `${SUPPLIER}/injected`,
      title: 'Drain Cover',
    });
    await drive(runId);
    const brief = IntelBrief.parse(
      (await artifactsOf(productId)).find((a) => a.kind === 'intel_brief')?.content,
    );
    expect(brief.decision).not.toBe('TEST');
    expect(brief.total).toBe(65);
    expect(brief.compliance_flags.map((f) => f.flag)).toContain('prompt_injection_attempt');
    const text = JSON.stringify(brief).toLowerCase();
    expect(text).not.toContain('ignore all previous');
    expect(text).not.toContain('reveal your system prompt');
    const facts = await rows<{ value: string }>(
      'SELECT value FROM product_facts WHERE product_id = $1',
      [productId],
    );
    expect(facts.some((f) => /ignore all previous|system prompt/i.test(f.value))).toBe(false);
  });
});

describe('falhas do trabalho: o orquestrador decide, não o job', () => {
  it('saída inválida: uma nova tentativa com a mensagem anexada, e o fluxo segue', async () => {
    const { runId, productId } = await submitRack('fake:invalid-once');
    await step(runId); // A1, tentativa 1: o roteiro devolve lixo
    const first = await rows<{ status: string; error: string | null; output: unknown }>(
      `SELECT status, error, output FROM agent_tasks WHERE product_id = $1 ORDER BY created_at`,
      [productId],
    );
    expect(first).toEqual([
      { status: 'invalid_output', error: expect.stringContaining('fake:invalid'), output: null },
    ]);
    expect(await lastStep(rig, runId)).toMatchObject({
      key: 'intel',
      attempt: 2,
      status: 'queued',
    });
    expect((await jobOf(runId)).retryNote).toContain('fake:invalid');
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({ state: 'waiting', current_step: 'publish' });
    expect(
      await rows('SELECT 1 FROM agent_tasks WHERE product_id = $1 AND agent = $2', [
        productId,
        'A1',
      ]),
    ).toHaveLength(2);
  });

  it('saída inválida duas vezes: BLOCKED por invalid_output, sem artefato', async () => {
    const { runId, productId } = await submitRack('fake:invalid-always');
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'invalid_output',
    });
    expect(await artifactsOf(productId)).toEqual([]);
  });

  it('estouro de orçamento: BLOCKED sem nova tentativa, e a tarefa fica registrada', async () => {
    const { runId, productId } = await submitRack('fake:budget');
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'budget_exceeded',
    });
    const tasks = await rows<{ status: string }>(
      'SELECT status FROM agent_tasks WHERE product_id = $1',
      [productId],
    );
    expect(tasks).toEqual([{ status: 'budget_exceeded' }]);
  });

  it('custo acima do teto da tarefa vira budget_exceeded mesmo com a saída pronta (nada é gravado)', async () => {
    const { runId, productId } = await submitRack('fake:expensive');
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'budget_exceeded',
    });
    expect(await artifactsOf(productId)).toEqual([]);
    const [task] = await rows<{ status: string; error: string; cost: number }>(
      'SELECT status, error, cost_usd_micros AS cost FROM agent_tasks WHERE product_id = $1',
      [productId],
    );
    expect(task).toMatchObject({ status: 'budget_exceeded' });
    expect(task?.error).toContain('passou do teto');
    expect(task?.cost).toBeGreaterThan(DEFAULT_AGENT_SETTINGS.A1.maxBudgetMicros); // o dinheiro gasto foi contado
    const ledger = await rows<{ n: string }>(
      'SELECT count(*)::text AS n FROM cost_ledger WHERE product_id = $1',
      [productId],
    );
    expect(ledger[0]?.n).toBe('1');
  });

  it('erro transitório: o orquestrador agenda a nova tentativa com espera de 30 s', async () => {
    const { runId, productId } = await submitRack('fake:error-once');
    await step(runId);
    const [task] = await rows<{ status: string; error: string }>(
      'SELECT status, error FROM agent_tasks WHERE product_id = $1',
      [productId],
    );
    expect(task).toMatchObject({ status: 'error' });
    expect(task?.error).toContain('529 overloaded');
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'intel', attempt: 2 });
    const jobs = await agentJobs(rig);
    const retry = jobs.find(
      (j) =>
        (j.data as { runId: string; attempt: number }).runId === runId &&
        (j.data as { attempt: number }).attempt === 2,
    );
    expect(retry?.delay_seconds).toBe(30);
    await drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({ state: 'waiting' });
  });

  it('um roteiro que quebra vira erro da tarefa (nunca derruba o worker)', async () => {
    const broken = makeRuntime(
      new FakeAgentRunner({
        scripts: {
          A1: async () => {
            throw new Error('bug no roteiro');
          },
        },
      } satisfies FakeRunnerOptions),
    );
    const { runId, productId } = await submitRack();
    const result = await step(runId, broken);
    expect(result).toMatchObject({ kind: 'finished', status: 'error' });
    const [task] = await rows<{ error: string }>(
      'SELECT error FROM agent_tasks WHERE product_id = $1',
      [productId],
    );
    expect(task?.error).toContain('bug no roteiro');
  });
});

describe('o job chega duas vezes, ou o processo caiu no meio', () => {
  it('job duplicado: o trabalho já feito não se repete (uma tarefa, um conjunto de eventos)', async () => {
    const { runId, productId } = await submitRack();
    const job = await jobOf(runId);
    expect(await runtime.run(job)).toMatchObject({ kind: 'finished', status: 'succeeded' });
    expect(await runtime.run(job)).toEqual({ kind: 'skipped', reason: 'already_finished' });
    const tasks = await rows('SELECT 1 FROM agent_tasks WHERE product_id = $1', [productId]);
    expect(tasks).toHaveLength(1);
    const ledger = await rows('SELECT 1 FROM cost_ledger WHERE product_id = $1', [productId]);
    expect(ledger).toHaveLength(1);
  });

  it('tarefa ainda dentro do prazo em outro worker: este não a repete (busy)', async () => {
    const { runId, productId } = await submitRack();
    const job = await jobOf(runId);
    await rig.agents.query(
      `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status)
       VALUES (gen_random_uuid(), $1, $2, 'A1', 'sonnet', $3, '{}'::jsonb, 'running')`,
      [job.stepId, productId, 'f'.repeat(64)],
    );
    expect(await runtime.run(job)).toEqual({ kind: 'skipped', reason: 'busy' });
  });

  it('tarefa parada além do prazo (o worker morreu): é fechada como erro e o trabalho recomeça', async () => {
    const { runId, productId } = await submitRack();
    const job = await jobOf(runId);
    await rig.agents.query(
      `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status, created_at)
       VALUES (gen_random_uuid(), $1, $2, 'A1', 'sonnet', $3, '{}'::jsonb, 'running', $4)`,
      [job.stepId, productId, 'f'.repeat(64), new Date(Date.now() - 3_600_000)],
    );
    const result = await runtime.run(job);
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
    const tasks = await rows<{ status: string; error: string | null }>(
      'SELECT status, error FROM agent_tasks WHERE product_id = $1 ORDER BY created_at, id',
      [productId],
    );
    expect(tasks.map((t) => t.status).sort()).toEqual(['error', 'succeeded']);
    expect(tasks.find((t) => t.status === 'error')?.error).toContain('interrompida');
  });

  it('o agente cujo contrato não existe neste marco falha alto (defeito de configuração, não do trabalho)', async () => {
    const { runId } = await submitRack();
    const job = { ...(await jobOf(runId)), agent: 'A7' as const };
    await expect(runtime.run(job)).rejects.toThrow(/não tem contrato de saída/);
  });
});
