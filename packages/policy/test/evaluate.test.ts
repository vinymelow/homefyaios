/**
 * evaluate() (T-212, IMPLEMENTATION.md §9.1 e §9.3): a ordem das seis etapas, cada ramificação, e o registro dos números
 * exatos. INV-011: o padrão seguro é parar. Nenhuma regra casada exige aprovação; sem dado, a condição não vale; sem teto,
 * o que gasta é negado.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluate,
  type FactSnapshot,
  type FactValue,
  type PolicyConfig,
  type PolicyProposal,
} from '../src';

const APPROVAL = { expiresInMs: 4 * 3_600_000, maxDefers: 2, push: 'whatsapp' as const };

const config = (over: Partial<PolicyConfig> = {}): PolicyConfig => ({
  version: 'v-test',
  escalationActions: ['ads.activate'],
  denyRules: [
    { id: 'DENY-DATA', action: 'data.delete', reason: 'Apagar dados nunca é automático.' },
    { id: 'DENY-ANY-DELETE', action: '*.delete_*', reason: 'Nada é apagado.' },
  ],
  limits: [
    {
      id: 'LIM-ADS',
      key: 'ads.daily_spend_cap_cents',
      appliesTo: ['ads.*'],
      observed: 'account.spend_after_cents',
      whenUndefined: 'deny',
    },
    {
      id: 'LIM-AI',
      key: 'ai.daily_cap_cents',
      appliesTo: ['agents.*'],
      observed: 'account.spend_after_cents',
      whenUndefined: 'ignore',
    },
  ],
  rules: [
    {
      id: 'POL-PAGE-001',
      version: '1.0.0',
      action: 'shopify.publish_page',
      minLevelForAuto: 2,
      allowIf: [
        { fact: 'audit.verdict', op: 'eq', value: 'PASS' },
        { fact: 'audit.issue_count', op: 'eq', value: 0 },
        { fact: 'audit.html_bytes', op: 'lte', value: 61_440 },
        { fact: 'product.regulated', op: 'eq', value: false },
      ],
      approval: APPROVAL,
    },
    {
      id: 'POL-BUDGET-001',
      version: '1.0.0',
      action: 'ads.budget_change',
      minLevelForAuto: 3,
      allowIf: [
        { fact: 'proposal.delta_pct', op: 'lte', value: 20 },
        { fact: 'proposal.delta_pct', op: 'gt', value: 0 },
        { fact: 'entity.budget_changes_today', op: 'lt', value: 1 },
        {
          fact: 'account.spend_today_cents',
          op: 'lt',
          value: { limit: 'ads.daily_spend_cap_cents' },
        },
      ],
      approval: { ...APPROVAL, expiresInMs: 4 * 3_600_000 },
    },
    {
      id: 'POL-PAUSE-001',
      version: '1.0.0',
      action: 'ads.pause',
      minLevelForAuto: 0,
      allowIf: [],
      approval: APPROVAL,
    },
    {
      id: 'POL-EMPTY-001',
      version: '1.0.0',
      action: 'agents.note',
      minLevelForAuto: 0,
      allowIf: [],
      approval: APPROVAL,
    },
  ],
  ...over,
});

const proposal = (actionType: string, over: Partial<PolicyProposal> = {}): PolicyProposal => ({
  actionType,
  risk: 'low',
  moneyAtRiskCents: 0,
  ...over,
});

const snapshot = (over: Partial<FactSnapshot> = {}): FactSnapshot => ({
  killswitch: { level: 0 },
  autonomy: {},
  limits: {},
  facts: {},
  ...over,
});

const PASSING_PAGE: Record<string, FactValue> = {
  'audit.verdict': 'PASS',
  'audit.issue_count': 0,
  'audit.html_bytes': 30_000,
  'product.regulated': false,
};

describe('1 · kill switch', () => {
  it('nível 3 nega tudo, até o que tem regra e autonomia máxima', () => {
    const d = evaluate(
      proposal('shopify.publish_page'),
      snapshot({
        killswitch: { level: 3 },
        autonomy: { 'shopify.publish_page': 4 },
        facts: PASSING_PAGE,
      }),
      config(),
    );
    expect(d).toMatchObject({ decision: 'DENY', ruleIds: ['KILL-3'] });
    expect(d.reason).toContain('nível 3');
  });

  it('nível 2 nega anúncio, menos pausar, e não mexe no que não é anúncio', () => {
    const f = snapshot({
      killswitch: { level: 2 },
      autonomy: { 'shopify.publish_page': 2 },
      facts: PASSING_PAGE,
    });
    expect(evaluate(proposal('ads.budget_change'), f, config())).toMatchObject({
      decision: 'DENY',
      ruleIds: ['KILL-2'],
    });
    expect(evaluate(proposal('ads.create_campaign'), f, config())).toMatchObject({
      ruleIds: ['KILL-2'],
    });
    expect(
      evaluate(
        proposal('ads.pause'),
        {
          ...f,
          limits: { 'ads.daily_spend_cap_cents': 100 },
          facts: { 'account.spend_after_cents': 1 },
        },
        config(),
      ).ruleIds,
    ).toEqual(['POL-PAUSE-001']);
    expect(evaluate(proposal('shopify.publish_page'), f, config())).toMatchObject({
      decision: 'ALLOW',
    });
  });

  it('nível 1 nega escalada: ação listada, aumento de verba ou aumento sem dado; libera redução', () => {
    const f = (delta?: number): FactSnapshot =>
      snapshot({
        killswitch: { level: 1 },
        limits: { 'ads.daily_spend_cap_cents': 100 },
        facts: {
          'account.spend_after_cents': 1,
          ...(delta === undefined ? {} : { 'proposal.delta_pct': delta }),
        },
      });
    expect(evaluate(proposal('ads.activate'), f(), config())).toMatchObject({
      decision: 'DENY',
      ruleIds: ['KILL-1'],
    });
    expect(evaluate(proposal('ads.budget_change'), f(10), config())).toMatchObject({
      ruleIds: ['KILL-1'],
    });
    expect(evaluate(proposal('ads.budget_change'), f(), config())).toMatchObject({
      ruleIds: ['KILL-1'],
    }); // sem dado: trata como escalada
    expect(evaluate(proposal('ads.budget_change'), f(-10), config()).ruleIds).not.toContain(
      'KILL-1',
    );
    expect(evaluate(proposal('ads.pause'), f(), config()).ruleIds).toEqual(['POL-PAUSE-001']);
  });

  it('o kill switch vence a proibição, o teto e a regra (vem primeiro)', () => {
    const d = evaluate(proposal('data.delete'), snapshot({ killswitch: { level: 3 } }), config());
    expect(d.ruleIds).toEqual(['KILL-3']);
  });
});

describe('2 · proibições absolutas', () => {
  it('negam sem exceção, mesmo com autonomia máxima e condições verdadeiras', () => {
    const f = snapshot({ autonomy: { 'data.delete': 4, 'products.delete_all': 4 } });
    expect(evaluate(proposal('data.delete'), f, config())).toMatchObject({
      decision: 'DENY',
      ruleIds: ['DENY-DATA'],
      reason: 'Apagar dados nunca é automático.',
    });
    expect(evaluate(proposal('products.delete_all'), f, config()).ruleIds).toEqual([
      'DENY-ANY-DELETE',
    ]);
  });

  it('a proibição vem antes do teto', () => {
    const d = evaluate(
      proposal('data.delete'),
      snapshot(),
      config({
        limits: [
          {
            id: 'LIM-X',
            key: 'ads.daily_spend_cap_cents',
            appliesTo: ['data.*'],
            observed: 'account.spend_after_cents',
            whenUndefined: 'deny',
          },
        ],
      }),
    );
    expect(d.ruleIds).toEqual(['DENY-DATA']);
  });
});

describe('3 · tetos (limits)', () => {
  const ads = (over: Partial<FactSnapshot> = {}) =>
    snapshot({ autonomy: { 'ads.budget_change': 3 }, ...over });

  it('um teto que não se aplica à ação é ignorado', () => {
    const d = evaluate(
      proposal('shopify.publish_page'),
      snapshot({ autonomy: { 'shopify.publish_page': 2 }, facts: PASSING_PAGE }),
      config(),
    );
    expect(d.decision).toBe('ALLOW');
  });

  it('teto não definido pelo dono: o que gasta é negado (P-08); o que não gasta segue', () => {
    const denied = evaluate(
      proposal('ads.budget_change'),
      ads({ facts: { 'account.spend_after_cents': 10 } }),
      config(),
    );
    expect(denied).toMatchObject({
      decision: 'DENY',
      ruleIds: ['LIM-ADS'],
      limitBreached: 'ads.daily_spend_cap_cents',
    });
    expect(denied.reason).toContain('sem teto');
    const ignored = evaluate(proposal('agents.note'), snapshot(), config());
    expect(ignored).toMatchObject({ decision: 'ALLOW', ruleIds: ['POL-EMPTY-001'] });
  });

  it('teto definido mas sem o número observado: não libera', () => {
    const d = evaluate(
      proposal('ads.budget_change'),
      ads({ limits: { 'ads.daily_spend_cap_cents': 50_000 } }),
      config(),
    );
    expect(d).toMatchObject({
      decision: 'DENY',
      ruleIds: ['LIM-ADS'],
      limitBreached: 'ads.daily_spend_cap_cents',
    });
    expect(d.reason).toContain('account.spend_after_cents');
  });

  it('estourou: nega com a chave; exatamente no teto ainda passa; os números ficam registrados', () => {
    const over = evaluate(
      proposal('ads.budget_change'),
      ads({
        limits: { 'ads.daily_spend_cap_cents': 50_000 },
        facts: { 'account.spend_after_cents': 50_001 },
      }),
      config(),
    );
    expect(over).toMatchObject({ decision: 'DENY', limitBreached: 'ads.daily_spend_cap_cents' });
    expect(over.facts).toMatchObject({
      'limit:ads.daily_spend_cap_cents': 50_000,
      'account.spend_after_cents': 50_001,
    });
    const edge = evaluate(
      proposal('ads.budget_change'),
      ads({
        limits: { 'ads.daily_spend_cap_cents': 50_000 },
        facts: { 'account.spend_after_cents': 50_000 },
      }),
      config(),
    );
    expect(edge.decision).not.toBe('DENY');
  });
});

describe('4 · regra e nível de autonomia', () => {
  it('nenhuma regra casou: exige aprovação (nunca libera por omissão)', () => {
    const d = evaluate(
      proposal('klaviyo.send_campaign'),
      snapshot({ autonomy: { 'klaviyo.send_campaign': 4 } }),
      config(),
    );
    expect(d).toMatchObject({ decision: 'REQUIRE_APPROVAL', ruleIds: ['DEFAULT'] });
    expect(d.approval).toBeUndefined();
  });

  it('autonomia abaixo do nível pedido exige aprovação, e a ausência de registro vale zero', () => {
    const below = evaluate(
      proposal('shopify.publish_page'),
      snapshot({ autonomy: { 'shopify.publish_page': 1 }, facts: PASSING_PAGE }),
      config(),
    );
    expect(below).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      ruleIds: ['POL-PAGE-001'],
      approval: APPROVAL,
    });
    expect(below.facts['autonomy.level']).toBe(1);
    expect(below.reason).toContain('nível 1');
    const absent = evaluate(
      proposal('shopify.publish_page'),
      snapshot({ facts: PASSING_PAGE }),
      config(),
    );
    expect(absent.decision).toBe('REQUIRE_APPROVAL');
    expect(absent.facts['autonomy.level']).toBe(0);
  });
});

describe('4b · as condições são avaliadas também quando o nível já exige aprovação', () => {
  const BELOW = snapshot({ autonomy: { 'shopify.publish_page': 1 }, facts: PASSING_PAGE });

  it('condições verdadeiras: sem lista de falhas, e os fatos observados ficam registrados para o cartão', () => {
    const d = evaluate(proposal('shopify.publish_page'), BELOW, config());
    expect(d.decision).toBe('REQUIRE_APPROVAL');
    expect(d.failed).toBeUndefined();
    expect(d.reason).not.toContain('condição');
    expect(d.facts).toMatchObject({
      'audit.verdict': 'PASS',
      'audit.issue_count': 0,
      'audit.html_bytes': 30_000,
      'product.regulated': false,
      'autonomy.level': 1,
    });
  });

  it('condições falsas: o nível continua sendo o motivo, e as falhas aparecem na lista e na frase', () => {
    const d = evaluate(
      proposal('shopify.publish_page'),
      { ...BELOW, facts: { ...PASSING_PAGE, 'audit.verdict': 'REWORK' } },
      config(),
    );
    expect(d).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      ruleIds: ['POL-PAGE-001'],
      approval: APPROVAL,
    });
    expect(d.failed).toEqual([
      { fact: 'audit.verdict', op: 'eq', expected: 'PASS', observed: 'REWORK' },
    ]);
    expect(d.reason).toContain('nível 1');
    expect(d.reason).toContain('Uma condição da regra POL-PAGE-001 não vale');
    expect(d.reason).toContain('audit.verdict = PASS (observado: REWORK)');
  });

  it('várias falhas: a frase conta todas', () => {
    const d = evaluate(proposal('shopify.publish_page'), { ...BELOW, facts: {} }, config());
    expect(d.failed).toHaveLength(4);
    expect(d.reason).toContain('4 condições da regra POL-PAGE-001 não valem');
  });
});

describe('5 · condições da regra', () => {
  const ok = snapshot({ autonomy: { 'shopify.publish_page': 2 }, facts: PASSING_PAGE });

  it('todas verdadeiras e autonomia suficiente: libera', () => {
    const d = evaluate(proposal('shopify.publish_page'), ok, config());
    expect(d).toMatchObject({ decision: 'ALLOW', ruleIds: ['POL-PAGE-001'] });
    expect(d.failed).toBeUndefined();
    expect(d.facts).toMatchObject({
      'audit.verdict': 'PASS',
      'audit.issue_count': 0,
      'audit.html_bytes': 30_000,
      'product.regulated': false,
      'autonomy.level': 2,
    });
  });

  it('uma condição falsa exige aprovação e diz qual', () => {
    const d = evaluate(
      proposal('shopify.publish_page'),
      { ...ok, facts: { ...PASSING_PAGE, 'audit.issue_count': 2 } },
      config(),
    );
    expect(d).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      ruleIds: ['POL-PAGE-001'],
      approval: APPROVAL,
    });
    expect(d.failed).toEqual([{ fact: 'audit.issue_count', op: 'eq', expected: 0, observed: 2 }]);
    expect(d.reason).toContain('Uma condição');
    expect(d.reason).toContain('audit.issue_count = 0 (observado: 2)');
  });

  it('várias condições falsas: todas listadas; fato sem dado conta como falso', () => {
    const d = evaluate(
      proposal('shopify.publish_page'),
      { ...ok, facts: { 'audit.verdict': 'REWORK' } },
      config(),
    );
    expect(d.decision).toBe('REQUIRE_APPROVAL');
    expect(d.failed?.map((c) => c.fact)).toEqual([
      'audit.verdict',
      'audit.issue_count',
      'audit.html_bytes',
      'product.regulated',
    ]);
    expect(d.reason).toContain('4 condições');
    expect(d.reason).toContain('sem dado');
  });

  it('a condição pode citar um teto da tabela limits; teto indefinido ou valor de outro tipo não libera', () => {
    const base = (limits: Record<string, number>, spend: FactValue) =>
      snapshot({
        autonomy: { 'ads.budget_change': 3 },
        limits: { 'ads.daily_spend_cap_cents': 50_000, ...limits },
        facts: {
          'proposal.delta_pct': 10,
          'entity.budget_changes_today': 0,
          'account.spend_today_cents': spend,
          'account.spend_after_cents': 100,
        },
      });
    expect(evaluate(proposal('ads.budget_change'), base({}, 49_999), config()).decision).toBe(
      'ALLOW',
    );
    const over = evaluate(proposal('ads.budget_change'), base({}, 50_000), config());
    expect(over.decision).toBe('REQUIRE_APPROVAL');
    expect(over.failed?.[0]).toEqual({
      fact: 'account.spend_today_cents',
      op: 'lt',
      expected: 50_000,
      observed: 50_000,
    });
    expect(over.facts['limit:ads.daily_spend_cap_cents']).toBe(50_000);
    // Condição com teto, mas o fato não é número: não libera.
    expect(evaluate(proposal('ads.budget_change'), base({}, 'muito'), config()).decision).toBe(
      'REQUIRE_APPROVAL',
    );
    // Teto que a condição cita e a tabela não tem: a condição não vale. (O teto de LIM-ADS é outro e está definido aqui.)
    const noCap = evaluate(
      proposal('ads.budget_change'),
      snapshot({
        autonomy: { 'ads.budget_change': 3 },
        limits: {},
        facts: {
          'proposal.delta_pct': 10,
          'entity.budget_changes_today': 0,
          'account.spend_today_cents': 1,
          'account.spend_after_cents': 1,
        },
      }),
      config({ limits: [] }),
    );
    expect(noCap.decision).toBe('REQUIRE_APPROVAL');
    expect(noCap.failed).toEqual([
      { fact: 'account.spend_today_cents', op: 'lt', expected: undefined, observed: 1 },
    ]);
    expect(noCap.reason).toContain('sem valor');
  });

  it('operador "in" aparece na descrição como lista', () => {
    const cfg = config({
      rules: [
        {
          id: 'POL-IN-001',
          version: '1.0.0',
          action: 'x.y',
          minLevelForAuto: 0,
          allowIf: [{ fact: 'product.stage', op: 'in', value: ['STAGED', 'PUBLISHED'] }],
          approval: APPROVAL,
        },
      ],
    });
    const d = evaluate(proposal('x.y'), snapshot({ facts: { 'product.stage': 'BLOCKED' } }), cfg);
    expect(d.failed).toEqual([
      { fact: 'product.stage', op: 'in', expected: ['STAGED', 'PUBLISHED'], observed: 'BLOCKED' },
    ]);
    expect(d.reason).toContain('product.stage em [STAGED, PUBLISHED]');
    expect(
      evaluate(proposal('x.y'), snapshot({ facts: { 'product.stage': 'STAGED' } }), cfg).decision,
    ).toBe('ALLOW');
  });
});

describe('propriedades da função', () => {
  it('é pura: a mesma entrada dá sempre a mesma decisão e nada de fora é alterado', () => {
    const f = snapshot({ autonomy: { 'shopify.publish_page': 2 }, facts: PASSING_PAGE });
    const p = proposal('shopify.publish_page');
    const c = config();
    const freeze = (o: object): void => {
      Object.freeze(o);
      for (const v of Object.values(o)) if (typeof v === 'object' && v !== null) freeze(v);
    };
    freeze(f);
    freeze(p);
    freeze(c);
    const first = evaluate(p, f, c);
    expect(evaluate(p, f, c)).toEqual(first);
  });

  it('o registro de fatos leva sempre o kill switch e a proposta (para explicar a decisão meses depois)', () => {
    const d = evaluate(
      proposal('klaviyo.send_campaign', { risk: 'high', moneyAtRiskCents: 12_345 }),
      snapshot(),
      config(),
    );
    expect(d.facts).toEqual({
      'killswitch.level': 0,
      'proposal.action_type': 'klaviyo.send_campaign',
      'proposal.risk': 'high',
      'proposal.money_at_risk_cents': 12_345,
    });
  });

  it('nunca libera uma ação que ninguém conhece, em nenhum nível de kill switch e de autonomia', () => {
    for (const level of [0, 1, 2, 3] as const) {
      for (const autonomy of [0, 1, 2, 3, 4]) {
        const d = evaluate(
          proposal('desconhecida.acao'),
          snapshot({ killswitch: { level }, autonomy: { 'desconhecida.acao': autonomy } }),
          config(),
        );
        expect(d.decision).not.toBe('ALLOW');
      }
    }
  });
});
