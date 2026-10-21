/**
 * T-201 — o carregador de playbooks: o arquivo real do repositório carrega, e cada defeito que um fluxo de produção não pode
 * ter (passo ou agente que não existe, ordem, ciclo sem limite, tipo ainda não suportado) impede o boot com a lista dos
 * problemas. O hash é do conteúdo, e uma versão antiga continua resolvível pelo banco (G-25).
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { knowledgePath } from '../../src/lib/resources';
import {
  PlaybookLoadError,
  PlaybookRegistry,
  blockingTerminal,
  compilePlaybook,
  hashPlaybookText,
  loadPlaybooks,
  nextInOrder,
} from '../../src/orchestrator/playbook-loader';

const REAL = readFileSync(knowledgePath('playbooks', 'PLB-SALES-001.yaml'), 'utf8');

/** Troca um trecho do arquivo real; falha se o trecho não existir (o teste não pode passar à toa). */
function mutate(from: string, to: string): string {
  expect(REAL, `o arquivo real não tem o trecho: ${from}`).toContain(from);
  return REAL.replace(from, to);
}

function problemsOf(text: string): string[] {
  try {
    compilePlaybook(text, 'teste.yaml');
  } catch (error) {
    if (error instanceof PlaybookLoadError) return error.problems;
    throw error;
  }
  return [];
}

describe('o playbook do repositório', () => {
  const loaded = compilePlaybook(REAL, 'PLB-SALES-001.yaml');

  it('carrega: onze passos (a porta dos concorrentes e a dos ativos no meio), teto de US$ 3,50 em micro-dólares (INV-010) e hash do conteúdo', () => {
    expect(loaded.definition.id).toBe('PLB-SALES-001');
    expect(loaded.definition.steps.map((s) => s.key)).toEqual([
      'intel',
      'competitors',
      'approve_competitors',
      'research',
      'copy',
      'assets',
      'approve_assets',
      'page',
      'audit',
      'publish',
      'block',
    ]);
    expect(loaded.maxCostMicros).toBe(3_500_000);
    expect(loaded.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(loaded.index.get('audit')).toBe(8);
  });

  it('os passos de agente seguem A1→A5, e cada um produz o artefato que o contrato do agente manda', () => {
    const agents = loaded.definition.steps.flatMap((s) =>
      s.kind === 'agent' ? [`${s.agent}:${s.output ?? '-'}`] : [],
    );
    expect(agents).toEqual([
      'A1:intel_brief',
      'A2:evidence_pack', // listar quem anuncia (D-20)
      'A2:evidence_pack', // extrair só os marcados
      'A3:copy',
      'A4:html',
      'A5:-',
    ]);
  });

  it('o terminal de parada e o passo seguinte na ordem declarada', () => {
    expect(blockingTerminal(loaded.definition)?.key).toBe('block');
    expect(nextInOrder(loaded.definition, 'intel')?.key).toBe('competitors');
    expect(nextInOrder(loaded.definition, 'publish')).toBeUndefined(); // o seguinte é terminal: não se cai nele
    expect(nextInOrder(loaded.definition, 'block')).toBeUndefined();
    expect(nextInOrder(loaded.definition, 'nao_existe')).toBeUndefined();
  });

  it('o registro acha o playbook pelo gatilho', () => {
    const registry = new PlaybookRegistry([loaded]);
    expect(registry.forTrigger('product.submitted')).toBe(loaded);
    expect(registry.forTrigger('product.stage.changed')).toBeUndefined();
    expect(registry.all()).toHaveLength(1);
  });
});

describe('o playbook de criativos do repositório (M5; ADR-041 ponto 1)', () => {
  const text = readFileSync(knowledgePath('playbooks', 'PLB-CREATIVE-001.yaml'), 'utf8');
  const loaded = compilePlaybook(text, 'PLB-CREATIVE-001.yaml');

  it('é iniciado por creatives.requested e tem teto de IA de US$ 4,00 (a soma do A6 e do A5 até três vezes cada, por causa do laço)', () => {
    expect(loaded.definition.id).toBe('PLB-CREATIVE-001');
    expect(loaded.definition.trigger.event).toBe('creatives.requested');
    expect(loaded.maxCostMicros).toBe(4_000_000);
    const registry = new PlaybookRegistry([compilePlaybook(REAL, 'PLB-SALES-001.yaml'), loaded]);
    expect(registry.forTrigger('creatives.requested')).toBe(loaded);
    expect(registry.forTrigger('product.submitted')?.definition.id).toBe('PLB-SALES-001');
  });

  it('brief → script_audit → approve_round → produce → review → block, cada um no estágio do produto que o G-108 manda', () => {
    expect(
      loaded.definition.steps.map(
        (s) => `${s.key}:${s.kind}${s.kind === 'engine' ? `(${s.engine})` : ''}:${s.stage}`,
      ),
    ).toEqual([
      'brief:agent:CREATIVE_BRIEF',
      'script_audit:agent:CREATIVE_BRIEF',
      'approve_round:engine(creatives.approve_round):CREATIVE_BRIEF',
      'produce:engine(creatives.produce):CREATIVES',
      'review:engine(creatives.review):CREATIVE_REVIEW',
      'block:terminal:BLOCKED',
    ]);
  });

  it('o roteiro é auditado antes de qualquer vídeo: PASS vai ao cartão da rodada, REWORK volta ao brief até duas vezes, BLOCK para', () => {
    const audit = loaded.definition.steps.find((s) => s.key === 'script_audit');
    expect(audit?.kind === 'agent' && audit.agent).toBe('A5');
    expect(audit?.kind === 'agent' && audit.branches).toEqual({
      PASS: 'approve_round',
      REWORK: { goto: 'brief', max: 2, then: 'block' },
      BLOCK: 'block',
    });
    // o cartão da rodada (a porta 4) só abre depois do brief E do Auditor; a produção, depois do brief, do Auditor E do dono
    const approve = loaded.definition.steps.find((s) => s.key === 'approve_round');
    expect(approve?.kind === 'engine' && approve.needs).toEqual(['brief', 'script_audit']);
    const produce = loaded.definition.steps.find((s) => s.key === 'produce');
    expect(produce?.kind === 'engine' && produce.needs).toEqual([
      'brief',
      'script_audit',
      'approve_round',
    ]);
  });

  it('o A6 produz o brief (creative_brief) e o Auditor não produz artefato', () => {
    const brief = loaded.definition.steps.find((s) => s.key === 'brief');
    expect(brief?.kind === 'agent' && [brief.agent, brief.output]).toEqual([
      'A6',
      'creative_brief',
    ]);
  });
});

describe('hash do conteúdo', () => {
  it('é estável com quebras de linha do Windows e muda com qualquer edição do texto', () => {
    expect(hashPlaybookText(REAL.replace(/\n/g, '\r\n'))).toBe(hashPlaybookText(REAL));
    expect(hashPlaybookText(`${REAL}\n# nota`)).not.toBe(hashPlaybookText(REAL));
    expect(compilePlaybook(REAL, 'a.yaml').hash).toBe(hashPlaybookText(REAL));
  });
});

describe('playbook inválido impede o boot, com a lista de problemas (T-201)', () => {
  it.each([
    ['YAML quebrado', 'id: [\n', 'YAML inválido'],
    ['campo desconhecido', mutate('sla_minutes: 60', 'sla_minutes: 60\nextra: 1'), 'extra'],
    [
      'passo repetido',
      mutate(
        '  - key: research',
        '  - key: intel\n    kind: agent\n    agent: A1\n    stage: INTELLIGENCE\n    output: intel_brief\n  - key: research',
      ),
      'chave de passo repetida',
    ],
    [
      'needs cita passo que não existe',
      mutate('needs: [intel, research]', 'needs: [intel, pesquisa]'),
      'needs cita o passo "pesquisa", que não existe',
    ],
    [
      'needs cita passo que vem depois',
      mutate('needs: [intel, research]', 'needs: [intel, research, page]'),
      'needs cita "page", que não vem antes',
    ],
    [
      'agente sem definição neste marco',
      mutate('agent: A2', 'agent: A8'),
      'o agente A8 ainda não tem definição neste marco',
    ],
    [
      'saída diferente da do contrato do agente',
      mutate('output: evidence_pack', 'output: copy'),
      'A2 produz evidence_pack, mas o passo declara output copy',
    ],
    [
      'agente sem artefato (A5) com output declarado',
      mutate('    stage: AUDIT\n', '    stage: AUDIT\n    output: copy\n'),
      'A5 produz nenhum artefato, mas o passo declara output copy',
    ],
    [
      'A5 sem dizer o que fazer com o veredicto',
      mutate(
        '    branches:\n      PASS: publish\n      REWORK: { goto: copy, max: 2, then: block }\n      BLOCK: block\n',
        '',
      ),
      'o passo de A5 precisa dizer o que fazer em PASS, REWORK, BLOCK',
    ],
    [
      'A1 sem dizer o que fazer com a decisão',
      mutate(
        '    branches:\n      TEST: competitors\n      KIT_ONLY: block\n      ASK_OWNER: block\n      NEEDS_DATA: block\n      REJECT: block\n',
        '',
      ),
      'o passo de A1 precisa dizer o que fazer em TEST, KIT_ONLY, ASK_OWNER, NEEDS_DATA, REJECT',
    ],
    [
      'A3 sem dizer o que fazer com o status',
      mutate('    branches:\n      OK: assets\n      THIN_FACTS: block\n', ''),
      'o passo de A3 precisa dizer o que fazer em OK, THIN_FACTS',
    ],
    ['falta o ramo de uma decisão', mutate('      REJECT: block\n', ''), 'falta o ramo REJECT'],
    ['falta o ramo THIN_FACTS', mutate('      THIN_FACTS: block\n', ''), 'falta o ramo THIN_FACTS'],
    [
      'rótulo que o agente não devolve',
      mutate('      TEST: competitors\n', '      TEST: competitors\n      PASS: research\n'),
      'A1 não devolve "PASS" (devolve: TEST, KIT_ONLY, ASK_OWNER, NEEDS_DATA, REJECT)',
    ],
    [
      'ramos num agente que não devolve desfecho',
      mutate(
        '    output: evidence_pack\n',
        '    output: evidence_pack\n    branches:\n      OK: copy\n',
      ),
      'A2 não devolve um desfecho para ramificar',
    ],
    ['falta um ramo', mutate('      BLOCK: block\n', ''), 'falta o ramo BLOCK'],
    [
      'ramo para passo que não existe',
      mutate('      PASS: publish', '      PASS: publicar'),
      'o ramo PASS vai para "publicar", que não existe',
    ],
    [
      'goto para a frente',
      mutate(
        'REWORK: { goto: copy, max: 2, then: block }',
        'REWORK: { goto: publish, max: 2, then: block }',
      ),
      'goto só volta',
    ],
    [
      'goto sem max',
      mutate('REWORK: { goto: copy, max: 2, then: block }', 'REWORK: { goto: copy, then: block }'),
      'max',
    ],
    [
      'then para passo que não existe',
      mutate('then: block }', 'then: fim }'),
      'termina em "fim", que não existe',
    ],
  ])('%s', (_name, text, fragment) => {
    const problems = problemsOf(text);
    expect(problems.length, `nenhum problema para: ${_name}`).toBeGreaterThan(0);
    expect(problems.join('\n')).toContain(fragment);
  });

  it('ciclo sem limite: um ramo simples que volta fecha um laço que nunca termina', () => {
    const problems = problemsOf(mutate('      BLOCK: block\n', '      BLOCK: copy\n'));
    expect(problems.join('\n')).toMatch(
      /ciclo sem limite \(copy → assets → approve_assets → page → audit → copy\)/,
    );
  });

  it('o ramo que pula para um destino que depende de um passo pulado é recusado', () => {
    const text = mutate('      PASS: publish', '      PASS: publish').replace(
      'needs: [page, audit]',
      'needs: [page, audit, copy]',
    ); // copy vem antes de audit: ok
    expect(problemsOf(text)).toEqual([]);
    // publish passa a depender de um passo que fica DEPOIS do Auditor: o ramo PASS pularia o que ele precisa.
    const skipping = REAL.replace(
      '  - key: publish',
      '  - key: extra\n    kind: agent\n    agent: A4\n    stage: PAGE_BUILD\n    needs: [copy]\n    output: html\n  - key: publish',
    ).replace('needs: [page, audit]', 'needs: [page, audit, extra]');
    expect(problemsOf(skipping).join('\n')).toContain(
      'pula para "publish", que depende de "extra", ainda não executado',
    );
  });

  it('passo de proposta com ação sem contrato é recusado (INV-005)', () => {
    expect(
      problemsOf(mutate('action: shopify.publish_page', 'action: tiktok.launch_ad')).join('\n'),
    ).toContain('a ação tiktok.launch_ad ainda não tem contrato de proposta');
  });

  it('terminal: precisa existir um com estágio BLOCKED, e o primeiro passo não pode ser terminal', () => {
    expect(problemsOf(mutate('stage: BLOCKED', 'stage: ARCHIVED')).join('\n')).toContain(
      'falta um passo terminal com estágio BLOCKED',
    );
    const first = REAL.replace(
      'steps:\n',
      'steps:\n  - key: inicio\n    kind: terminal\n    stage: BLOCKED\n',
    );
    expect(problemsOf(first).join('\n')).toContain('o primeiro passo não pode ser terminal');
  });

  it('passo que nenhum caminho alcança', () => {
    const orphan = `${REAL}  - key: sobra\n    kind: agent\n    agent: A4\n    stage: PAGE_BUILD\n    needs: [copy]\n    output: html\n`;
    expect(problemsOf(orphan).join('\n')).toContain('sobra: nenhum caminho chega a este passo');
  });

  it('gatilho ainda não suportado', () => {
    expect(
      problemsOf(mutate('event: product.submitted', 'event: catalog.synced')).join('\n'),
    ).toContain('o gatilho catalog.synced ainda não é suportado');
  });

  it('passo de marco futuro sem chave também é recusado, apontando "?" no lugar do nome', () => {
    const problems = problemsOf(
      mutate('  - key: research', '  - kind: wait_event\n  - key: research'),
    );
    expect(problems[0]).toContain('o tipo de passo "wait_event" (?) chega com um marco seguinte');
  });

  it.each(['wait_event', 'fanout'])(
    'tipo de passo de marco futuro (%s) é recusado com mensagem clara',
    (kind) => {
      const text = mutate(
        '  - key: research',
        `  - key: futuro\n    kind: ${kind}\n  - key: research`,
      );
      const problems = problemsOf(text);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(
        `o tipo de passo "${kind}" (futuro) chega com um marco seguinte`,
      );
    },
  );

  it('o gatilho creatives.requested é suportado (M5), e o passo de motor carrega', () => {
    const text = `id: PLB-TEST-003
version: 1.0.0
subject: product
trigger: { event: creatives.requested }
sla_minutes: 60
max_cost_usd: 3.00
steps:
  - key: produce
    kind: engine
    engine: creatives.produce
    stage: CREATIVES
  - key: block
    kind: terminal
    stage: BLOCKED
`;
    expect(problemsOf(text)).toEqual([]);
    const loaded = compilePlaybook(text, 'motor.yaml');
    expect(loaded.definition.steps[0]).toMatchObject({
      kind: 'engine',
      engine: 'creatives.produce',
      needs: [],
    });
  });

  it('motor que não está na lista fechada, ou entrada que vem depois, impede o boot', () => {
    const base = (engine: string, needs = '') => `id: PLB-TEST-004
version: 1.0.0
subject: product
trigger: { event: creatives.requested }
sla_minutes: 60
max_cost_usd: 3.00
steps:
  - key: produce
    kind: engine
    engine: ${engine}
    stage: CREATIVES${needs}
  - key: review
    kind: engine
    engine: creatives.review
    stage: CREATIVE_REVIEW
  - key: block
    kind: terminal
    stage: BLOCKED
`;
    expect(problemsOf(base('creatives.fly')).join('\n')).toContain('engine');
    expect(problemsOf(base('creatives.produce', '\n    needs: [review]')).join('\n')).toContain(
      'needs cita "review", que não vem antes',
    );
  });

  it('teto de IA com mais de duas casas decimais é recusado (dinheiro não passa por float, INV-010)', () => {
    expect(problemsOf(mutate('max_cost_usd: 3.50', 'max_cost_usd: 0.005')).join('\n')).toContain(
      'no máximo duas casas decimais',
    );
  });

  it('junta TODOS os problemas, não só o primeiro', () => {
    const text = mutate('agent: A2', 'agent: A7').replace('output: copy', 'output: html');
    expect(problemsOf(text).length).toBeGreaterThanOrEqual(2);
  });
});

describe('carregar a pasta', () => {
  const dir = (files: Record<string, string>): string => {
    const d = mkdtempSync(join(tmpdir(), 'playbooks-'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
    return d;
  };

  it('a pasta do repositório carrega', () => {
    expect(
      loadPlaybooks()
        .all()
        .map((p) => p.definition.id),
    ).toEqual(['PLB-ADS-001', 'PLB-CREATIVE-001', 'PLB-SALES-001']);
  });

  it('pasta sem playbook é erro, e um arquivo ruim derruba o conjunto com o nome do arquivo', () => {
    expect(() => loadPlaybooks(dir({ 'leia-me.txt': 'x' }))).toThrow(/nenhum playbook/);
    const mixed = dir({ 'bom.yaml': REAL, 'ruim.yml': 'id: [\n' });
    expect(() => loadPlaybooks(mixed)).toThrow(/ruim\.yml: YAML inválido/);
  });

  it('id repetido e gatilho repetido são recusados (um evento inicia uma execução só)', () => {
    const outro = REAL.replace('id: PLB-SALES-001', 'id: PLB-SALES-002');
    expect(() => loadPlaybooks(dir({ 'a.yaml': REAL, 'b.yaml': REAL }))).toThrow(
      /PLB-SALES-001 aparece em mais de um arquivo/,
    );
    expect(() => loadPlaybooks(dir({ 'a.yaml': REAL, 'b.yaml': outro }))).toThrow(
      /gatilho product.submitted aparece em mais de um playbook/,
    );
  });
});

describe('versões no banco (G-25): mudar o arquivo nunca altera uma execução em andamento', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });

  it('register é idempotente e resolve devolve a versão exata pelo hash', async () => {
    const pool = db.pool('scheduler_rw');
    const v1 = compilePlaybook(REAL, 'a.yaml');
    const v2 = compilePlaybook(mutate('sla_minutes: 60', 'sla_minutes: 90'), 'b.yaml');
    await new PlaybookRegistry([v1]).register(pool);
    await new PlaybookRegistry([v1]).register(pool); // repetir não duplica
    const { rows } = await db.admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM playbook_versions',
    );
    expect(rows[0]?.n).toBe(1);

    // O arquivo "mudou" (v2 é o vigente), mas a execução antiga continua com a v1, lida do banco.
    const registry = new PlaybookRegistry([v2]);
    const current = await registry.resolve(pool, 'PLB-SALES-001', v2.hash);
    expect(current).toBe(v2);
    const old = await registry.resolve(pool, 'PLB-SALES-001', v1.hash);
    expect(old.hash).toBe(v1.hash);
    expect(old.definition.sla_minutes).toBe(60);
    expect(old.maxCostMicros).toBe(3_500_000);
    expect(old.index.get('publish')).toBe(9);

    await expect(registry.resolve(pool, 'PLB-SALES-001', 'f'.repeat(64))).rejects.toThrow(
      /não está registrada/,
    );
  });

  it('a versão guardada é imutável (gatilho do banco)', async () => {
    await expect(db.admin.query(`UPDATE playbook_versions SET version = '9.9.9'`)).rejects.toThrow(
      /append-only|imut/i,
    );
  });
});
