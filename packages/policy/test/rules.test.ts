/**
 * Carregamento das regras (IMPLEMENTATION.md §9.2): tudo que dá para errar numa regra falha ANTES de produção.
 */
import { describe, expect, it } from 'vitest';
import {
  FACT_CATALOG,
  LIMIT_CATALOG,
  compilePolicy,
  evaluate,
  isFactPath,
  isLimitKey,
  parseDuration,
} from '../src';

const rule = (over: Record<string, unknown> = {}) => ({
  id: 'POL-PAGE-001',
  version: '1.0.0',
  action: 'shopify.publish_page',
  min_level_for_auto: 3,
  allow_if: [{ fact: 'audit.verdict', op: 'eq', value: 'PASS' }],
  approval: { expires_in: '4h', max_defers: 2, push: 'whatsapp' },
  ...over,
});
const deny = {
  id: 'POL-DENY-001',
  version: '1.0.0',
  deny: [{ id: 'DENY-DATA', action: 'data.delete', reason: 'Nunca.' }],
};
const limits = {
  id: 'POL-LIMITS-001',
  version: '1.0.0',
  limits: [
    {
      id: 'LIM-ADS',
      key: 'ads.daily_spend_cap_cents',
      applies_to: ['ads.*'],
      observed: 'account.spend_after_cents',
      when_undefined: 'deny',
    },
  ],
};
const kill = { id: 'POL-KILL-001', version: '1.0.0', escalation_actions: ['ads.activate'] };

const problems = (...files: unknown[]) => compilePolicy(files, 'v').problems;

describe('compilePolicy: arquivos válidos', () => {
  it('M12 (ADR-054 ponto 6) · `auto_notice: true` marca a regra que avisa o dono ao liberar sozinha; o padrão é não avisar', () => {
    const { config } = compilePolicy([rule({ auto_notice: true })], 'v');
    expect(config?.rules[0]?.autoNotice).toBe(true);
    expect(compilePolicy([rule()], 'v').config?.rules[0]?.autoNotice).toBe(false);
    expect(problems(rule({ auto_notice: 'sim' }))).toEqual([
      expect.stringContaining('auto_notice'),
    ]);
  });

  it('junta regras, proibições, tetos e escaladas num PolicyConfig', () => {
    const { config, problems: p } = compilePolicy([rule(), deny, limits, kill], 'abc123');
    expect(p).toEqual([]);
    expect(config).toEqual({
      version: 'abc123',
      rules: [
        {
          id: 'POL-PAGE-001',
          version: '1.0.0',
          action: 'shopify.publish_page',
          minLevelForAuto: 3,
          allowIf: [{ fact: 'audit.verdict', op: 'eq', value: 'PASS' }],
          approval: { expiresInMs: 4 * 3_600_000, maxDefers: 2, push: 'whatsapp' },
          autoNotice: false,
        },
      ],
      denyRules: [{ id: 'DENY-DATA', action: 'data.delete', reason: 'Nunca.' }],
      limits: [
        {
          id: 'LIM-ADS',
          key: 'ads.daily_spend_cap_cents',
          appliesTo: ['ads.*'],
          observed: 'account.spend_after_cents',
          whenUndefined: 'deny',
        },
      ],
      escalationActions: ['ads.activate'],
    });
  });

  it('a configuração compilada decide de verdade', () => {
    const { config } = compilePolicy([rule(), deny], 'v');
    expect(config).not.toBeNull();
    const d = evaluate(
      { actionType: 'data.delete', risk: 'low', moneyAtRiskCents: 0 },
      { killswitch: { level: 0 }, autonomy: {}, limits: {}, facts: {} },
      config as NonNullable<typeof config>,
    );
    expect(d).toMatchObject({ decision: 'DENY', ruleIds: ['DENY-DATA'] });
  });

  it('aceita a condição com teto, com lista e com booleano/texto', () => {
    expect(
      problems(
        rule({
          allow_if: [
            {
              fact: 'account.spend_today_cents',
              op: 'lt',
              value: { limit: 'ads.daily_spend_cap_cents' },
            },
            { fact: 'product.stage', op: 'in', value: ['STAGED', 'PUBLISHED'] },
            { fact: 'product.margin_ok', op: 'eq', value: true },
            { fact: 'audit.verdict', op: 'neq', value: 'BLOCK' },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('prazos: minutos, horas e dias', () => {
    expect(parseDuration('30m')).toBe(1_800_000);
    expect(parseDuration('4h')).toBe(14_400_000);
    expect(parseDuration('2d')).toBe(172_800_000);
  });
});

describe('compilePolicy: o que falha no carregamento', () => {
  it('fato que não existe no catálogo', () => {
    expect(
      problems(rule({ allow_if: [{ fact: 'product.vibes', op: 'eq', value: true }] })),
    ).toEqual(['POL-PAGE-001/allow_if[0]: o fato "product.vibes" não existe no catálogo']);
  });

  it.each([
    [
      'operador de ordem em fato que não é número',
      { fact: 'audit.verdict', op: 'gt', value: 1 },
      'gt só serve para fato numérico',
    ],
    [
      'valor de tipo errado',
      { fact: 'audit.issue_count', op: 'eq', value: 'zero' },
      'audit.issue_count é number, mas o valor "zero" é string',
    ],
    ['nulo onde se espera número', { fact: 'audit.issue_count', op: 'eq', value: null }, 'é null'],
    ['"in" sem lista', { fact: 'audit.verdict', op: 'in', value: 'PASS' }, '"in" pede uma lista'],
    [
      'lista fora do "in"',
      { fact: 'audit.verdict', op: 'eq', value: ['PASS'] },
      'pede um valor só',
    ],
    [
      'elemento de tipo errado na lista',
      { fact: 'audit.verdict', op: 'in', value: ['PASS', 3] },
      'é number',
    ],
    [
      'teto que a tabela limits não conhece',
      { fact: 'account.spend_today_cents', op: 'lt', value: { limit: 'ads.vibes' } },
      'o teto "ads.vibes" não existe',
    ],
    [
      'teto contra fato que não é número',
      { fact: 'audit.verdict', op: 'eq', value: { limit: 'ads.daily_spend_cap_cents' } },
      'só fato numérico compara com um teto',
    ],
    [
      '"in" contra teto',
      {
        fact: 'account.spend_today_cents',
        op: 'in',
        value: { limit: 'ads.daily_spend_cap_cents' },
      },
      '"in" não compara com um teto',
    ],
  ])('%s', (_name, condition, expected) => {
    const found = problems(rule({ allow_if: [condition] }));
    expect(
      found.some((m) => m.includes(expected)),
      JSON.stringify(found),
    ).toBe(true);
  });

  it('id repetido (entre arquivos e dentro do arquivo de proibições)', () => {
    expect(problems(rule(), rule({ action: 'shopify.update_description' }))).toContain(
      'o id POL-PAGE-001 aparece mais de uma vez',
    );
    const twice = {
      ...deny,
      deny: [...deny.deny, { id: 'DENY-DATA', action: 'x.y', reason: 'r' }],
    };
    expect(problems(twice)).toContain('o id DENY-DATA aparece mais de uma vez');
  });

  it('duas regras para a mesma ação', () => {
    expect(problems(rule(), rule({ id: 'POL-PAGE-002' }))).toContain(
      'POL-PAGE-002: a ação shopify.publish_page já tem outra regra',
    );
  });

  it('teto: chave desconhecida, fato observado inexistente ou que não é número', () => {
    const bad = (over: Record<string, unknown>) => ({
      ...limits,
      limits: [{ ...limits.limits[0], ...over }],
    });
    expect(problems(bad({ key: 'ads.vibes' }))).toContain(
      'POL-LIMITS-001/LIM-ADS: o teto "ads.vibes" não existe em limits',
    );
    expect(problems(bad({ observed: 'product.vibes' }))).toContain(
      'POL-LIMITS-001/LIM-ADS: o fato observado "product.vibes" precisa existir e ser numérico',
    );
    expect(problems(bad({ observed: 'audit.verdict' }))).toContain(
      'POL-LIMITS-001/LIM-ADS: o fato observado "audit.verdict" precisa existir e ser numérico',
    );
  });

  it('forma do arquivo: campo desconhecido, ação com curinga numa regra, prazo e nível fora do intervalo', () => {
    expect(problems(rule({ extra: 1 })).length).toBeGreaterThan(0);
    expect(problems(rule({ action: 'shopify.*' })).join(' ')).toContain('sem curinga');
    expect(
      problems(rule({ approval: { expires_in: '0h', max_defers: 2, push: 'whatsapp' } })).join(' '),
    ).toContain('prazo como');
    expect(
      problems(rule({ approval: { expires_in: '4h', max_defers: 9, push: 'whatsapp' } })).length,
    ).toBeGreaterThan(0);
    expect(problems(rule({ min_level_for_auto: 5 })).length).toBeGreaterThan(0);
    expect(problems(rule({ id: 'pol-1' })).length).toBeGreaterThan(0);
  });

  it('arquivo que não é objeto', () => {
    expect(problems(null).length).toBeGreaterThan(0);
    expect(problems('texto').length).toBeGreaterThan(0);
  });

  it('qualquer problema derruba tudo: não há configuração pela metade', () => {
    const result = compilePolicy(
      [rule(), rule({ id: 'POL-PAGE-002', allow_if: [{ fact: 'x.y', op: 'eq', value: 1 }] })],
      'v',
    );
    expect(result.config).toBeNull();
    expect(result.problems.length).toBeGreaterThan(0);
  });

  it('a mensagem diz de qual arquivo veio o erro', () => {
    expect(problems({ id: 'POL-X-001' })[0]).toContain('arquivo #1 (POL-X-001)');
    expect(problems(null)[0]).toContain('arquivo #1:');
  });
});

describe('catálogos', () => {
  it('fatos e tetos conhecidos', () => {
    expect(isFactPath('audit.verdict')).toBe(true);
    expect(isFactPath('audit.vibes')).toBe(false);
    expect(isLimitKey('ads.daily_spend_cap_cents')).toBe(true);
    expect(isLimitKey('constructor')).toBe(false);
    expect(
      Object.keys(FACT_CATALOG).every((k) =>
        /^(proposal|entity|product|account|data|audit|creative|research|asset|plan|revision|regression|gate|outcome|test_cutoff|retention_reply|retention_klaviyo|social_reply)\./.test(
          k,
        ),
      ),
    ).toBe(true);
    expect(Object.keys(LIMIT_CATALOG)).toContain('agents.concurrency');
  });
});
