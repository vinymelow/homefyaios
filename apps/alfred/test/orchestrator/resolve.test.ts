/**
 * `resolveNext`, a função pura do orquestrador (§7.3, §7.4): para cada histórico de passos, UMA decisão. Cada regra de
 * retentativa, espera, volta do Auditor e teto de custo tem o seu caso, porque é aqui que o dinheiro e o "padrão seguro é
 * parar" (INV-011) são decididos.
 */
import { readFileSync } from 'node:fs';
import type { PlaybookStep } from '@homefy/contracts/playbook';
import { InvariantError } from '@homefy/core';
import { describe, expect, it } from 'vitest';
import { knowledgePath } from '../../src/lib/resources';
import { compilePlaybook, type LoadedPlaybook } from '../../src/orchestrator/playbook-loader';
import {
  INVALID_OUTPUT_RETRIES,
  RETRY_DELAYS_SECONDS,
  describeBlock,
  relaunchLast,
  resolveNext,
  type BlockReason,
  type Decision,
  type StepOutcome,
  type StepRecord,
  type StepStatus,
} from '../../src/orchestrator/resolve';

const pb = compilePlaybook(
  readFileSync(knowledgePath('playbooks', 'PLB-SALES-001.yaml'), 'utf8'),
  'PLB-SALES-001.yaml',
);

type Entry = [key: string, status: StepStatus, outcome?: StepOutcome];

/** O desfecho de um passo que ramifica e concluiu sem que o teste diga outro: a decisão TEST do A1, a copy OK do A3. */
const DEFAULT_LABEL: Readonly<Record<string, string>> = { intel: 'TEST', copy: 'OK' };

/** Monta o histórico: `seq` cresce, e a tentativa de cada passo conta quantas vezes ele já apareceu. */
function timeline(...entries: Entry[]): StepRecord[] {
  const attempts = new Map<string, number>();
  return entries.map(([key, status, outcome], i) => {
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);
    const fallback =
      status === 'succeeded' && DEFAULT_LABEL[key] ? { label: DEFAULT_LABEL[key] } : null;
    return {
      id: `rec-${i + 1}`,
      key,
      attempt,
      seq: i + 1,
      status,
      outcome: outcome ?? fallback,
    };
  });
}

const OPTIONS = { floorSeq: 0, costMicros: 0 };
const next = (history: StepRecord[], over: Partial<typeof OPTIONS> = {}, playbook = pb): Decision =>
  resolveNext(playbook, history, { ...OPTIONS, ...over });

/** Os passos antes do Auditor, já concluídos (a porta dos concorrentes inclusa, D-20). */
const UP_TO_PAGE: Entry[] = [
  ['intel', 'succeeded'],
  ['competitors', 'succeeded'],
  ['approve_competitors', 'succeeded'],
  ['research', 'succeeded'],
  ['copy', 'succeeded'],
  ['assets', 'succeeded'],
  ['approve_assets', 'succeeded'],
  ['page', 'succeeded'],
];
const startOf = (d: Decision) => {
  expect(d.kind).toBe('start');
  return d as Extract<Decision, { kind: 'start' }>;
};
const finishOf = (d: Decision) => {
  expect(d.kind).toBe('finish');
  return d as Extract<Decision, { kind: 'finish' }>;
};

/** O playbook real com os passos trocados por `mutate` (a função pura não revalida: aqui se provam os ramos defensivos). */
function variant(mutate: (steps: PlaybookStep[]) => PlaybookStep[]): LoadedPlaybook {
  const steps = mutate(structuredClone(pb.definition.steps));
  return {
    ...pb,
    definition: { ...pb.definition, steps },
    index: new Map(steps.map((s, i) => [s.key, i])),
  };
}

describe('começo e espera', () => {
  it('sem histórico, começa pelo primeiro passo (A1, tentativa 1, sem espera)', () => {
    const d = startOf(next([]));
    expect(d).toMatchObject({ attempt: 1, delaySeconds: 0, retryNote: null, reworkOf: null });
    expect(d.step.key).toBe('intel');
  });

  it.each<StepStatus>(['queued', 'running', 'waiting'])(
    'com o último passo %s, espera (nada a decidir agora)',
    (status) => {
      expect(next(timeline(['intel', status]))).toEqual({ kind: 'wait' });
    },
  );
});

describe('o fluxo padrão', () => {
  it('cada passo concluído leva ao seguinte, na ordem declarada', () => {
    const order = [
      'intel',
      'competitors',
      'approve_competitors',
      'research',
      'copy',
      'assets',
      'approve_assets',
      'page',
      'audit',
    ];
    for (let n = 1; n < order.length; n += 1) {
      const history = timeline(...order.slice(0, n).map((key): Entry => [key, 'succeeded']));
      expect(startOf(next(history)).step.key).toBe(order[n]);
    }
  });

  it('o Auditor PASS leva à proposta de publicar (que depende da página e do veredicto)', () => {
    const d = startOf(next(timeline(...UP_TO_PAGE, ['audit', 'succeeded', { verdict: 'PASS' }])));
    expect(d.step.key).toBe('publish');
    expect(d.reworkOf).toBeNull();
  });

  it('proposta executada fecha a execução (não se cai no terminal que vem depois dela)', () => {
    const d = next(
      timeline(
        ...UP_TO_PAGE,
        ['audit', 'succeeded', { verdict: 'PASS' }],
        ['publish', 'succeeded'],
      ),
    );
    expect(d).toMatchObject({ kind: 'complete', after: { key: 'publish' } });
  });

  it('o último passo que trabalha, sem proposta depois dele, também fecha a execução', () => {
    const mini = variant((steps) =>
      steps
        .filter((s) => ['intel', 'block'].includes(s.key))
        .map((s) => (s.kind === 'agent' ? { ...s, branches: undefined } : s)),
    );
    expect(next(timeline(['intel', 'succeeded']), {}, mini)).toMatchObject({
      kind: 'complete',
      after: { key: 'intel' },
    });
  });

  it('um passo cujas entradas não existem não começa (needs_unmet)', () => {
    const d = finishOf(next(timeline(['research', 'succeeded'])));
    expect(d).toMatchObject({ reason: 'needs_unmet', terminal: { key: 'block' } });
    expect(d.detail).toContain('"copy" precisa de "intel"');
  });
});

describe('o Auditor: PASS, REWORK com volta limitada e BLOCK', () => {
  const audited = (...verdicts: ('PASS' | 'REWORK' | 'BLOCK')[]): Entry[] => {
    const entries: Entry[] = [...UP_TO_PAGE];
    verdicts.forEach((verdict, i) => {
      entries.push(['audit', 'succeeded', { verdict }]);
      if (i < verdicts.length - 1)
        entries.push(
          ['copy', 'succeeded'],
          ['assets', 'succeeded'],
          ['approve_assets', 'succeeded'],
          ['page', 'succeeded'],
        );
    });
    return entries;
  };

  it('REWORK volta ao redator, como tentativa 2, apontando o veredicto que mandou refazer', () => {
    const history = timeline(...audited('REWORK'));
    const d = startOf(next(history));
    expect(d.step.key).toBe('copy');
    expect(d.attempt).toBe(2);
    expect(d.reworkOf).toBe(history[history.length - 1]?.id);
  });

  it('a segunda volta ainda é permitida (max: 2)...', () => {
    const d = startOf(next(timeline(...audited('REWORK', 'REWORK'))));
    expect(d).toMatchObject({ attempt: 3 });
    expect(d.step.key).toBe('copy');
  });

  it('...a terceira não: o fluxo para em BLOCKED por rework_limit', () => {
    const d = finishOf(next(timeline(...audited('REWORK', 'REWORK', 'REWORK'))));
    expect(d).toMatchObject({
      reason: 'rework_limit',
      terminal: { key: 'block', stage: 'BLOCKED' },
    });
  });

  it('depois de o dono mandar repetir, as voltas anteriores não contam', () => {
    const history = timeline(...audited('REWORK', 'REWORK', 'REWORK'));
    const floor = history[history.length - 1]?.seq ?? 0;
    // No histórico novo, o próximo REWORK é o primeiro depois da ordem do dono.
    const after = timeline(...audited('REWORK', 'REWORK', 'REWORK'), [
      'audit',
      'succeeded',
      { verdict: 'REWORK' },
    ]);
    expect(startOf(next(after, { floorSeq: floor })).step.key).toBe('copy');
  });

  it('BLOCK para em BLOCKED, sem volta', () => {
    expect(finishOf(next(timeline(...audited('BLOCK'))))).toMatchObject({
      reason: 'audit_block',
      terminal: { key: 'block' },
    });
  });

  it('Auditor sem veredicto (ou com veredicto sem ramo) para por segurança', () => {
    expect(finishOf(next(timeline(...UP_TO_PAGE, ['audit', 'succeeded']))).reason).toBe(
      'missing_verdict',
    );
    const noBranch = variant((steps) =>
      steps.map((s) => {
        if (s.kind === 'agent' && s.key === 'audit' && s.branches) {
          const { BLOCK: _dropped, ...rest } = s.branches;
          return { ...s, branches: rest };
        }
        return s;
      }),
    );
    expect(
      finishOf(
        next(timeline(...UP_TO_PAGE, ['audit', 'succeeded', { verdict: 'BLOCK' }]), {}, noBranch),
      ).reason,
    ).toBe('missing_verdict');
  });

  it('ramo simples também serve a REWORK (volta ao destino marcando o veredicto de origem) e a PASS para terminal', () => {
    const plain = variant((steps) =>
      steps.map((s) =>
        s.kind === 'agent' && s.key === 'audit' && s.branches
          ? { ...s, branches: { PASS: 'block', REWORK: 'copy', BLOCK: 'block' } }
          : s,
      ),
    );
    const history = timeline(...UP_TO_PAGE, ['audit', 'succeeded', { verdict: 'REWORK' }]);
    expect(startOf(next(history, {}, plain))).toMatchObject({ reworkOf: 'rec-9' });
    // PASS que vai para um terminal não carrega motivo de bloqueio.
    const passToTerminal = timeline(...UP_TO_PAGE, ['audit', 'succeeded', { verdict: 'PASS' }]);
    expect(finishOf(next(passToTerminal, {}, plain)).reason).toBeNull();
    // REWORK direto para um terminal é o limite de voltas zerado.
    const reworkToTerminal = variant((steps) =>
      steps.map((s) =>
        s.kind === 'agent' && s.key === 'audit' && s.branches
          ? { ...s, branches: { ...s.branches, REWORK: 'block' } }
          : s,
      ),
    );
    expect(finishOf(next(history, {}, reworkToTerminal)).reason).toBe('rework_limit');
  });

  it('ramo para passo que não existe é erro de invariante (o carregador já impede)', () => {
    const broken = variant((steps) =>
      steps.map((s) =>
        s.kind === 'agent' && s.key === 'audit' && s.branches
          ? { ...s, branches: { ...s.branches, PASS: 'nada' } }
          : s,
      ),
    );
    expect(() =>
      next(timeline(...UP_TO_PAGE, ['audit', 'succeeded', { verdict: 'PASS' }]), {}, broken),
    ).toThrow(InvariantError);
  });
});

describe('falhas de agente (§7.4)', () => {
  const failed = (key: string, failure: StepOutcome['failure'], message = 'm'): Entry => [
    key,
    'failed',
    { failure, message },
  ];

  it('saída inválida: uma nova tentativa, com a mensagem de validação anexada; na segunda, para', () => {
    expect(INVALID_OUTPUT_RETRIES).toBe(1);
    const first = startOf(next(timeline(failed('intel', 'invalid_output', 'faltou facts'))));
    expect(first).toMatchObject({ attempt: 2, retryNote: 'faltou facts', delaySeconds: 0 });
    const second = finishOf(
      next(
        timeline(failed('intel', 'invalid_output'), failed('intel', 'invalid_output', 'de novo')),
      ),
    );
    expect(second).toMatchObject({ reason: 'invalid_output', detail: 'de novo' });
  });

  it('saída inválida sem mensagem: a nova tentativa vai sem anotação', () => {
    const d = startOf(next(timeline(['intel', 'failed', { failure: 'invalid_output' }])));
    expect(d.retryNote).toBeNull();
  });

  it('saída inválida com "block" no playbook: sem nova tentativa', () => {
    const strict = variant((steps) =>
      steps.map((s) =>
        s.kind === 'agent' && s.key === 'intel'
          ? { ...s, on: { ...s.on, invalid_output: 'block' as const } }
          : s,
      ),
    );
    expect(finishOf(next(timeline(failed('intel', 'invalid_output')), {}, strict)).reason).toBe(
      'invalid_output',
    );
  });

  it('estouro de orçamento: nunca tenta de novo, a execução vai para BLOCKED', () => {
    expect(finishOf(next(timeline(failed('copy', 'budget_exceeded', 'US$ 0,60')))).reason).toBe(
      'budget_exceeded',
    );
  });

  it('erro transitório: 3 retentativas, com 30 s, 2 min e 8 min de espera; a quarta falha para', () => {
    expect(RETRY_DELAYS_SECONDS).toEqual([30, 120, 480]);
    const entries: Entry[] = [];
    for (const delay of RETRY_DELAYS_SECONDS) {
      entries.push(failed('intel', 'error'));
      const d = startOf(next(timeline(...entries)));
      expect(d).toMatchObject({
        delaySeconds: delay,
        attempt: entries.length + 1,
        retryNote: null,
      });
      expect(d.step.key).toBe('intel');
    }
    entries.push(failed('intel', 'error', 'rede caiu'));
    expect(finishOf(next(timeline(...entries)))).toMatchObject({
      reason: 'error',
      detail: 'rede caiu',
    });
  });

  it('falha sem tipo registrado conta como erro transitório', () => {
    expect(startOf(next(timeline(['intel', 'failed']))).delaySeconds).toBe(30);
  });

  it('erro com "block" no playbook: sem retentativa', () => {
    const strict = variant((steps) =>
      steps.map((s) =>
        s.kind === 'agent' && s.key === 'intel'
          ? { ...s, on: { ...s.on, error: 'block' as const } }
          : s,
      ),
    );
    expect(finishOf(next(timeline(failed('intel', 'error')), {}, strict)).reason).toBe('error');
  });

  it('a contagem recomeça depois de um sucesso do mesmo passo e não mistura tipos de falha', () => {
    const history = timeline(
      ['intel', 'succeeded'],
      ['competitors', 'succeeded'],
      ['approve_competitors', 'succeeded'],
      ['research', 'succeeded'],
      failed('copy', 'error'),
      failed('copy', 'error'),
      ['copy', 'succeeded'],
      ['assets', 'succeeded'],
      ['approve_assets', 'succeeded'],
      ['page', 'succeeded'],
      ['audit', 'succeeded', { verdict: 'REWORK' }],
      failed('copy', 'error'), // a única falha desde o último sucesso do copy
    );
    expect(startOf(next(history)).delaySeconds).toBe(30);
    const mixed = timeline(failed('intel', 'error'), failed('intel', 'invalid_output', 'x'));
    expect(startOf(next(mixed)).retryNote).toBe('x'); // a primeira saída inválida ainda tem a sua nova tentativa
  });

  it('depois da ordem do dono (floorSeq), as falhas antigas não contam', () => {
    const old: Entry[] = [1, 2, 3, 4].map(() => failed('intel', 'error'));
    expect(finishOf(next(timeline(...old))).reason).toBe('error');
    const history = timeline(...old, failed('intel', 'error'));
    expect(startOf(next(history, { floorSeq: 4 })).delaySeconds).toBe(30);
  });

  it('a retentativa também respeita o teto de custo', () => {
    const d = finishOf(next(timeline(failed('intel', 'error')), { costMicros: pb.maxCostMicros }));
    expect(d.reason).toBe('cost_cap');
  });
});

describe('falhas da proposta', () => {
  const published = (failure?: StepOutcome['failure']): StepRecord[] =>
    timeline(...UP_TO_PAGE, ['audit', 'succeeded', { verdict: 'PASS' }], [
      'publish',
      'failed',
      failure ? { failure } : undefined,
    ] as Entry);

  it.each<[StepOutcome['failure'], BlockReason]>([
    ['denied', 'proposal_denied'],
    ['rejected', 'proposal_rejected'],
    ['expired', 'proposal_expired'],
    ['proposal_failed', 'proposal_failed'],
    [undefined, 'proposal_failed'],
    ['error', 'proposal_failed'],
  ])('%s → BLOCKED (%s), nunca uma nova proposta sozinha', (failure, reason) => {
    expect(finishOf(next(published(failure))).reason).toBe(reason);
  });
});

describe('teto de custo (§7.3)', () => {
  it('antes de criar qualquer passo, gasto >= teto bloqueia por cost_cap', () => {
    expect(next([], { costMicros: pb.maxCostMicros - 1 }).kind).toBe('start');
    for (const costMicros of [pb.maxCostMicros, pb.maxCostMicros + 1]) {
      expect(finishOf(next([], { costMicros })).reason).toBe('cost_cap');
    }
  });

  it('chegar a um terminal não custa nada: o teto não impede encerrar', () => {
    const history = timeline(...UP_TO_PAGE, ['audit', 'succeeded', { verdict: 'BLOCK' }]);
    expect(finishOf(next(history, { costMicros: pb.maxCostMicros * 2 })).reason).toBe(
      'audit_block',
    );
  });
});

describe('invariantes defensivas', () => {
  it('passo do histórico que não existe no playbook, ou que é terminal, é erro de invariante', () => {
    expect(() => next(timeline(['fantasma', 'succeeded']))).toThrow(InvariantError);
    expect(() => next(timeline(['block', 'succeeded']))).toThrow(InvariantError);
  });

  it('playbook que começa por terminal, ou sem terminal de BLOCKED, é erro de invariante', () => {
    const terminalFirst = variant((steps) => [
      ...steps.filter((s) => s.kind === 'terminal'),
      ...steps,
    ]);
    expect(() => next([], {}, terminalFirst)).toThrow(/não começa por um passo que trabalha/);
    const noBlocked = variant((steps) =>
      steps.map((s) => (s.kind === 'terminal' ? { ...s, stage: 'ARCHIVED' as const } : s)),
    );
    expect(() => next([], { costMicros: pb.maxCostMicros }, noBlocked)).toThrow(
      /não tem terminal de BLOCKED/,
    );
    expect(() =>
      next(
        [],
        {},
        variant(() => []),
      ),
    ).toThrow(InvariantError);
  });
});

describe('repetir o passo em que parou (ordem do dono)', () => {
  it('sem histórico não há o que repetir; passo desconhecido ou terminal também não', () => {
    expect(relaunchLast(pb, [], OPTIONS)).toBeNull();
    expect(relaunchLast(pb, timeline(['fantasma', 'failed']), OPTIONS)).toBeNull();
    expect(relaunchLast(pb, timeline(['block', 'succeeded']), OPTIONS)).toBeNull();
  });

  it('cria a tentativa seguinte do mesmo passo, sem espera', () => {
    const history = timeline(
      ['intel', 'succeeded'],
      ['competitors', 'failed', { failure: 'budget_exceeded' }],
    );
    const d = startOf(relaunchLast(pb, history, { floorSeq: 2, costMicros: 0 }) as Decision);
    expect(d).toMatchObject({ attempt: 2, delaySeconds: 0, reworkOf: null });
    expect(d.step.key).toBe('competitors');
  });

  it('o teto de custo continua valendo: repetir não compra mais IA do que o fluxo permite', () => {
    const history = timeline(['intel', 'failed', { failure: 'error' }]);
    const d = relaunchLast(pb, history, { floorSeq: 1, costMicros: pb.maxCostMicros });
    expect(d).toMatchObject({ kind: 'finish', reason: 'cost_cap' });
  });
});

describe('mensagens para o dono', () => {
  const reasons: BlockReason[] = [
    'cost_cap',
    'budget_exceeded',
    'invalid_output',
    'error',
    'audit_block',
    'rework_limit',
    'missing_verdict',
    'needs_unmet',
    'proposal_denied',
    'proposal_rejected',
    'proposal_expired',
    'proposal_failed',
    'engine_failed',
  ];
  it.each(reasons)('%s tem texto em português e aceita um detalhe', (reason) => {
    const plain = describeBlock(reason, '');
    expect(plain.length).toBeGreaterThan(10);
    expect(plain.endsWith('.')).toBe(true);
    expect(describeBlock(reason, 'detalhe X')).toBe(`${plain} detalhe X`);
  });
});

describe('o passo de motor (M5; ADR-041 ponto 2)', () => {
  const engines = compilePlaybook(
    `id: PLB-TEST-002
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
  - key: review
    kind: engine
    engine: creatives.review
    stage: CREATIVE_REVIEW
    needs: [produce]
  - key: block
    kind: terminal
    stage: BLOCKED
`,
    'motores.yaml',
  );
  const go = (history: StepRecord[]): Decision => resolveNext(engines, history, OPTIONS);

  it('começa pelo primeiro motor e espera enquanto ele trabalha', () => {
    expect(startOf(go([])).step).toMatchObject({ key: 'produce', kind: 'engine' });
    for (const status of ['running', 'waiting'] as const) {
      expect(go(timeline(['produce', status]))).toEqual({ kind: 'wait' });
    }
  });

  it('motor concluído leva ao seguinte; o último fecha a execução (nunca cai no terminal)', () => {
    expect(startOf(go(timeline(['produce', 'succeeded']))).step.key).toBe('review');
    expect(go(timeline(['produce', 'succeeded'], ['review', 'succeeded']))).toMatchObject({
      kind: 'complete',
      after: { key: 'review' },
    });
  });

  it('motor que falhou PARA com o motivo e a frase dele: repetir o mesmo passo daria o mesmo resultado, quem repete é o dono', () => {
    const d = finishOf(
      go(timeline(['produce', 'failed', { failure: 'engine_failed', message: 'faltou o brief.' }])),
    );
    expect(d).toMatchObject({
      reason: 'engine_failed',
      detail: 'faltou o brief.',
      terminal: { key: 'block' },
    });
  });

  it('o motor que espera uma proposta diz como ela acabou: negada, rejeitada ou vencida usam o motivo de proposta, com a frase do motor (ADR-043)', () => {
    for (const [failure, reason] of [
      ['denied', 'proposal_denied'],
      ['rejected', 'proposal_rejected'],
      ['expired', 'proposal_expired'],
    ] as const) {
      const d = finishOf(
        go(timeline(['produce', 'failed', { failure, message: 'Nenhum vídeo foi gerado.' }])),
      );
      expect(d, failure).toMatchObject({
        reason,
        detail: 'Nenhum vídeo foi gerado.',
        terminal: { key: 'block' },
      });
      // o texto do dono é o de qualquer proposta, mais a frase do motor
      expect(describeBlock(reason, d.detail)).toMatch(/Nenhum vídeo foi gerado\.$/);
    }
  });

  it('o teto de custo e as entradas valem para o motor como para qualquer passo', () => {
    const unmet = relaunchLast(
      engines,
      timeline(['review', 'failed', { failure: 'engine_failed', message: 'x' }]),
      { floorSeq: 1, costMicros: 0 },
    );
    expect(finishOf(unmet as Decision).reason).toBe('needs_unmet');
    const capped = resolveNext(engines, timeline(['produce', 'succeeded']), {
      floorSeq: 0,
      costMicros: engines.maxCostMicros,
    });
    expect(finishOf(capped).reason).toBe('cost_cap');
  });

  it('repetir o passo de motor bloqueado cria a tentativa seguinte', () => {
    const history = timeline(['produce', 'failed', { failure: 'engine_failed', message: 'x' }]);
    const d = startOf(relaunchLast(engines, history, { floorSeq: 1, costMicros: 0 }) as Decision);
    expect(d).toMatchObject({ attempt: 2, delaySeconds: 0 });
    expect(d.step.key).toBe('produce');
  });
});
