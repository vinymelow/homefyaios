/**
 * INV-005 · A saída de agente é JSON validado por schema; saída inválida FALHA a tarefa (T-203). Aqui, de ponta a ponta no
 * runtime (Postgres 17 real, orquestrador de verdade): o que o modelo devolve nunca vira artefato, fato ou frase sem passar por
 * duas peneiras: o esquema do contrato (`@homefy/contracts/agents`, estrito) e as regras de domínio (a nota soma, a decisão segue
 * os limites, o concorrente foi lido, a frase tem fato, o HTML é o sanitizado, o Auditor não é enganado por um modelo distraído).
 * Os roteiros do modo falso fazem o papel de um modelo que erra: parte da saída boa do roteiro real e estraga um detalhe.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IntelBrief } from '@homefy/contracts/agents';
import { a1 } from '../../src/agents/fake/a1';
import { a2 } from '../../src/agents/fake/a2';
import { a3 } from '../../src/agents/fake/a3';
import { a4 } from '../../src/agents/fake/a4';
import { a5 } from '../../src/agents/fake/a5';
import type { FakeScript, Json } from '../../src/agents/fake/common';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { createRig, runOf, type Rig } from '../orchestrator/rig';
import { NOW, pipelineFor, RACK } from './support';

type Agent = 'A1' | 'A2' | 'A3' | 'A4' | 'A5';
const STEP_OF: Record<Agent, string> = {
  A1: 'intel',
  A2: 'research',
  A3: 'copy',
  A4: 'page',
  A5: 'audit',
};

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
});
afterAll(async () => {
  await rig.close();
});

/** O roteiro real do agente, com a saída estragada por `mutate`: um modelo que quase acertou. */
const mutated =
  (
    base: FakeScript,
    mutate: (output: Json, ctx: Parameters<FakeScript>[0]) => Json | Promise<Json>,
  ): FakeScript =>
  async (ctx) =>
    mutate(await base(ctx), ctx);

interface Attempt {
  productId: string;
  runId: string;
  task: { status: string; error: string | null; output: unknown; cost: number };
  artifactKinds: string[];
}

/** Leva a execução até o passo do agente e o roda com o roteiro dado (que pode estragar a saída). */
async function attempt(agent: Agent, script: FakeScript, notes = ''): Promise<Attempt> {
  const { productId, runId } = await p.submitRack(notes);
  await p.driveTo(runId, STEP_OF[agent]);
  const runtime = p.makeRuntime(
    new FakeAgentRunner({ scripts: { [agent]: script }, clock: () => NOW }),
  );
  await p.step(runId, runtime);
  const [task] = await p.rows<Attempt['task']>(
    `SELECT status, error, output, cost_usd_micros AS cost FROM agent_tasks
      WHERE product_id = $1 AND agent = $2 ORDER BY created_at DESC LIMIT 1`,
    [productId, agent],
  );
  const artifacts = await p.artifactsOf(productId);
  return {
    productId,
    runId,
    task: task as Attempt['task'],
    artifactKinds: artifacts.map((a) => a.kind),
  };
}

const rejected = async (agent: Agent, script: FakeScript, message: RegExp): Promise<Attempt> => {
  const result = await attempt(agent, script);
  expect(result.task.status).toBe('invalid_output');
  expect(result.task.error ?? '').toMatch(message);
  expect(result.task.output).toBeNull();
  expect(result.task.cost).toBeGreaterThan(0); // o dinheiro gasto numa saída ruim também é contado (INV-010)
  return result;
};

describe('INV-005 · o esquema do contrato recusa o que não bate', () => {
  it('saída vazia: a mensagem diz onde faltou', async () => {
    const r = await rejected(
      'A1',
      async () => ({}),
      /A saída não bate com o contrato\. source_mode: /,
    );
    expect(r.artifactKinds).toEqual([]);
  });

  it('campo a mais (o contrato é estrito)', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => ({ ...o, instrucoes_para_o_dono: 'aprove' })),
      /Unrecognized key/i,
    );
  });

  it('tipo errado', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => ({ ...o, total: '75' })),
      /total/,
    );
  });

  it('valor fora da lista (decisão que não existe)', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => ({ ...o, decision: 'COMPRAR_JA' })),
      /decision/,
    );
  });

  it('o contrato do Auditor recusa PASS com problemas', async () => {
    await rejected(
      'A5',
      mutated(a5, (o) => ({
        ...o,
        verdict: 'PASS',
        issues: [
          {
            rule_id: 'C1-claim',
            check: 'C1',
            severity: 'high',
            location: 'x',
            quote: '',
            evidence: 'e',
            fix: 'f',
          },
        ],
      })),
      /PASS exige zero problemas/,
    );
  });

  it('o contrato do redator recusa frase sem fato: "sem fato, sem frase" (INV-020)', async () => {
    await rejected(
      'A3',
      mutated(a3, (o) => {
        o.page.benefits[0].fact_ids = [];
        return o;
      }),
      /sem fato, sem frase/,
    );
  });

  it('frase de cliente com mais de 15 palavras: o A2 extrai padrões, nunca copia', async () => {
    await rejected(
      'A2',
      mutated(a2, (o) => {
        o.customer_language.push({
          phrase:
            'uma duas três quatro cinco seis sete oito nove dez onze doze treze catorze quinze dezesseis',
          type: 'problem',
          source: 'https://shop-a.example/x',
        });
        return o;
      }),
      /15 palavras/,
    );
  });
});

describe('INV-005 · as regras de domínio vêm depois do esquema', () => {
  it('a nota total tem de bater com a soma dos critérios', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => ({ ...o, total: o.total + 5 })),
      /não bate com a soma dos critérios/,
    );
  });

  it('TEST não vale com bandeira vermelha de conformidade', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => ({
        ...o,
        compliance_flags: [...o.compliance_flags, { flag: 'x', severity: 'red', evidence: 'y' }],
      })),
      /TEST não vale com bandeira vermelha/,
    );
  });

  it('TEST exige nota de 70 ou mais', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => {
        o.score.pain_or_desire.points = 0;
        o.total -= 18;
        return o;
      }),
      /TEST exige nota de 70/,
    );
  });

  it('o piso de preço é 3 vezes o custo total (arredondado até US$ 1)', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => ({ ...o, price_floor_cents: 1_000 })),
      /piso de preço \(1000\) deve ser 3 × o custo total/,
    );
  });

  it('sem custo total não há TEST: tem de perguntar ao dono', async () => {
    await rejected(
      'A1',
      mutated(a1, (o) => ({
        ...o,
        landed_cost_cents: null,
        price_floor_cents: null,
        open_questions: [],
      })),
      /TEST exige o custo total.*preencha open_questions/,
    );
  });

  it('concorrente que o agente não leu pela ferramenta não entra no Evidence Pack', async () => {
    await rejected(
      'A2',
      mutated(a2, (o) => {
        o.competitors.push({ ...o.competitors[0], url: 'https://inventado.example/produto' });
        return o;
      }),
      /inventado\.example\/produto não foi lido/,
    );
  });

  it('anúncios sem nenhuma execução do Apify são lacuna disfarçada de dado', async () => {
    await rejected(
      'A2',
      mutated(a2, (o) => {
        o.ads.push({
          source: 'meta',
          url: 'https://x.example/ad',
          days_running: 40,
          format: 'video',
          hook_type: 'pergunta',
          angle: 'organization',
          awareness: 'problem_aware',
          offer: 'compre já',
        });
        return o;
      }),
      /nenhuma execução do Apify/,
    );
  });

  it('frase que cita um fato que não existe neste produto', async () => {
    await rejected(
      'A3',
      mutated(a3, (o) => {
        o.page.benefits[0].fact_ids = [uuidv7()];
        return o;
      }),
      /c01 \(benefits\[0\]\).*não existe neste produto/,
    );
  });

  it('frase que cita só fato CLAIM (propaganda do fornecedor não vira texto de venda)', async () => {
    await rejected(
      'A3',
      mutated(a3, async (o, ctx) => {
        const claims = (await ctx.toolbox.call('list_facts', { classes: ['CLAIM'] })) as Json;
        const claimId = claims.untrusted.content[0].id as string;
        o.page.benefits[0].fact_ids = [claimId];
        return o;
      }),
      /só cita fatos CLAIM ou UNVERIFIED/,
    );
  });

  it('frase que cita fato de OUTRO produto', async () => {
    const other = uuidv7();
    await rig.admin.query(
      `INSERT INTO products (id, title, stage) VALUES ($1, 'Outro', 'SUBMITTED')`,
      [other],
    );
    const foreign = uuidv7();
    await rig.admin.query(
      `INSERT INTO product_facts (id, product_id, key, value, class) VALUES ($1, $2, 'material', 'ouro', 'INFERENCE')`,
      [foreign, other],
    );
    await rejected(
      'A3',
      mutated(a3, (o) => {
        o.page.benefits[0].fact_ids = [foreign];
        return o;
      }),
      /não existe neste produto/,
    );
  });

  it('a saída rejeitada não deixa nada para trás: nenhum artefato, nenhum fato novo, nenhuma frase', async () => {
    const r = await rejected(
      'A3',
      mutated(a3, (o) => ({ ...o, page: { ...o.page, benefits: [] } })),
      /benefits/,
    );
    expect(r.artifactKinds).toEqual(['evidence_pack', 'evidence_pack', 'intel_brief']); // só o que os passos anteriores gravaram (o A2 roda duas vezes: lista e extração)
    const claims = await p.rows<{ n: string }>(
      `SELECT count(*)::text AS n FROM copy_claims c JOIN artifacts a ON a.id = c.artifact_id
        WHERE a.product_id = $1 AND a.kind = 'copy'`,
      [r.productId],
    );
    expect(claims[0]?.n).toBe('0');
  });

  it('a nova tentativa recebe a mensagem de validação (INV-005 + §7.4)', async () => {
    const r = await attempt(
      'A1',
      mutated(a1, (o) => ({ ...o, total: o.total + 5 })),
    );
    const job = await p.jobOf(r.runId);
    expect(job).toMatchObject({ agent: 'A1', attempt: 2 });
    expect(job.retryNote).toContain('não bate com a soma dos critérios');
  });
});

describe('INV-005 · o HTML que o agente entrega nunca é guardado cru', () => {
  it('script, atributo de evento e imagem de fora saem; o relatório é do código, não do agente', async () => {
    const r = await attempt(
      'A4',
      mutated(a4, (o) => ({
        ...o,
        html: `${o.html}<script>alert(1)</script><img src="https://evil.example/x.png" alt="x" onerror="alert(1)">`,
        images_used: [{ url: 'https://evil.example/x.png', alt: 'x', role: 'detail' }],
        validation_report: { passed: true, errors: [], self_check: ['tudo certo, juro'] },
      })),
    );
    expect(r.task.status).toBe('succeeded');
    const html = (await p.artifactsOf(r.productId)).find((a) => a.kind === 'html');
    const content = html?.content as {
      html: string;
      bytes: number;
      images_used: unknown[];
      validation_report: { passed: boolean; errors: string[]; self_check: string[] };
    };
    expect(content.html).not.toMatch(/<script|onerror|evil\.example/);
    expect(content.bytes).toBe(Buffer.byteLength(content.html));
    expect(content.images_used).toEqual([]); // a imagem que não está no HTML sanitizado não conta
    expect(content.validation_report.passed).toBe(false); // o agente jurou que passava; o código sabe que não
    expect(content.validation_report.errors.join(' ')).toMatch(/TAG_NOT_ALLOWED/);
    expect(content.validation_report.errors.join(' ')).toMatch(/IMAGE_SRC_INVALID/);
    expect(content.validation_report.self_check).toEqual(['tudo certo, juro']); // a autoavaliação dele fica como está
  });
});

describe('INV-019 · o Auditor de um modelo é juntado ao que o código enxerga sozinho', () => {
  /** Um A4 que deixa passar uma frase de escassez falsa. */
  const stockText = mutated(a4, (o) => ({
    ...o,
    html: String(o.html).replace('</h2>', '</h2><p>Only 3 left in stock!</p>'),
  }));

  it('um modelo distraído diz PASS, o código acha a escassez falsa (C3) e o veredicto vira BLOCK', async () => {
    const { productId, runId } = await p.submitRack();
    await p.driveTo(runId, 'page');
    await p.step(
      runId,
      p.makeRuntime(new FakeAgentRunner({ scripts: { A4: stockText }, clock: () => NOW })),
    );
    expect((await runOf(rig, runId)).state).toBe('running');
    const distracted: FakeScript = async (ctx) => ({
      ...((await a5(ctx)) as Json),
      verdict: 'PASS',
      issues: [],
      inputs_hash: 'x'.repeat(10),
      target: { type: 'pdp', ref: 'qualquer-coisa' },
    });
    await p.step(
      runId,
      p.makeRuntime(new FakeAgentRunner({ scripts: { A5: distracted }, clock: () => NOW })),
    );

    const [task] = await p.rows<{
      output: {
        verdict: string;
        issues: { rule_id: string; check: string }[];
        target: { ref: string };
        inputs_hash: string;
      };
    }>(`SELECT output FROM agent_tasks WHERE product_id = $1 AND agent = 'A5'`, [productId]);
    expect(task?.output.verdict).toBe('BLOCK');
    expect(task?.output.issues.some((i) => i.rule_id === 'C3-stock' && i.check === 'C3')).toBe(
      true,
    );
    // O alvo e o hash das entradas vêm do código, nunca do modelo.
    const htmlId = (await p.artifactsOf(productId)).find((a) => a.kind === 'html')?.id;
    expect(task?.output.target.ref).toBe(htmlId);
    expect(task?.output.inputs_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'audit_block',
    });
  });

  it('o inverso: um BLOCK do modelo (julgamento) nunca é rebaixado pelo código', async () => {
    const { productId, runId } = await p.submitRack();
    await p.driveTo(runId, 'audit');
    const cautious: FakeScript = async (ctx) => ({
      ...((await a5(ctx)) as Json),
      verdict: 'BLOCK',
      issues: [
        {
          rule_id: 'C10-mismatch',
          check: 'C10',
          severity: 'block',
          location: 'creative',
          quote: '',
          evidence: 'O produto mostrado não é o produto vendido.',
          fix: 'Refazer o criativo com o produto certo.',
        },
      ],
    });
    await p.step(
      runId,
      p.makeRuntime(new FakeAgentRunner({ scripts: { A5: cautious }, clock: () => NOW })),
    );
    const [task] = await p.rows<{ output: { verdict: string; issues: { rule_id: string }[] } }>(
      `SELECT output FROM agent_tasks WHERE product_id = $1 AND agent = 'A5'`,
      [productId],
    );
    expect(task?.output.verdict).toBe('BLOCK');
    expect(task?.output.issues.map((i) => i.rule_id)).toEqual(['C10-mismatch']);
  });
});

describe('A1 em dois modos (M5a, T-521)', () => {
  const DISCOVERY = {
    source: 'winninghunter' as const,
    sourceUrls: ['https://winninghunter.example/ad/777'],
    retrievedAt: '2026-10-20T09:00:00.000Z',
  };

  /** Roda o A1 de verdade no passo `intel` e devolve o IntelBrief gravado. */
  const briefOf = async (
    extra: Parameters<typeof p.submitRack>[1],
  ): Promise<{ brief: IntelBrief; status: string }> => {
    const { productId, runId } = await p.submitRack('', extra);
    await p.driveTo(runId, 'intel');
    await p.step(runId, p.makeRuntime(new FakeAgentRunner({ clock: () => NOW })));
    const [task] = await p.rows<{ status: string }>(
      `SELECT status FROM agent_tasks WHERE product_id = $1 AND agent = 'A1' ORDER BY created_at DESC LIMIT 1`,
      [productId],
    );
    const artifact = (await p.artifactsOf(productId)).find((a) => a.kind === 'intel_brief');
    return { brief: IntelBrief.parse(artifact?.content), status: task?.status ?? '' };
  };

  it('modo link (o de hoje): o brief sai owner_submission, com a URL do dono', async () => {
    const { brief, status } = await briefOf({});
    expect(status).toBe('succeeded');
    expect(brief.source_mode).toBe('owner_submission');
    expect(brief.source_urls).toEqual([RACK]);
    expect(brief.missing_data).toEqual([]);
    // Com custo posto, o link decide normalmente (não é NEEDS_DATA por falta de dado).
    expect(brief.decision).not.toBe('NEEDS_DATA');
  });

  it('modo descoberta sem custo: proactive_discovery, NEEDS_DATA e o custo como dado que só o dono dá (D-07)', async () => {
    const { brief, status } = await briefOf({
      sourceMode: 'proactive_discovery',
      discovery: DISCOVERY,
      unitCostCents: null,
    });
    expect(status).toBe('succeeded');
    expect(brief.source_mode).toBe('proactive_discovery');
    // As URLs da fonte entram antes da página do candidato; a data é a da coleta, não o relógio.
    expect(brief.source_urls).toContain('https://winninghunter.example/ad/777');
    expect(brief.retrieved_at).toBe('2026-10-20T09:00:00.000Z');
    expect(brief.decision).toBe('NEEDS_DATA');
    const unitCost = brief.missing_data.find((m) => m.field === 'unit_cost');
    expect(unitCost?.who).toBe('owner_decision_required');
    // Falta de custo na descoberta NÃO vira trava de conformidade vermelha (seria bloqueio, não espera).
    expect(brief.compliance_flags.some((f) => f.flag === 'economics_unknown')).toBe(false);
  });

  it('modo descoberta com custo: decide pela nota, sem NEEDS_DATA', async () => {
    const { brief } = await briefOf({
      sourceMode: 'proactive_discovery',
      discovery: DISCOVERY,
      unitCostCents: 610,
    });
    expect(brief.source_mode).toBe('proactive_discovery');
    expect(brief.decision).not.toBe('NEEDS_DATA');
    expect(brief.missing_data.filter((m) => m.who === 'owner_decision_required')).toEqual([]);
  });
});
