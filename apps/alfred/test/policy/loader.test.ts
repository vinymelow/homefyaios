/**
 * As políticas do repositório (knowledge/policies) compilam, e decidem como o Blueprint manda (T-212):
 * a página começa sempre em aprovação (INV-011), o que é proibido é negado sem exceção, e sem teto definido o que gasta é negado.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, type FactSnapshot, type PolicyConfig } from '@homefy/policy';
import { describe, expect, it } from 'vitest';
import { PolicyLoadError, loadPolicyConfig } from '../../src/policy/loader';

const config = loadPolicyConfig();
const snapshot = (over: Partial<FactSnapshot> = {}): FactSnapshot => ({
  killswitch: { level: 0 },
  autonomy: {},
  limits: {},
  facts: {},
  ...over,
});
const decide = (actionType: string, f: FactSnapshot, cfg: PolicyConfig = config) =>
  evaluate({ actionType, risk: 'low', moneyAtRiskCents: 0 }, f, cfg);

const PERFECT_PAGE = {
  'audit.verdict': 'PASS',
  'audit.issue_count': 0,
  'audit.claims_ok': true,
  'audit.html_valid': true,
  'audit.html_bytes': 20_000,
  'audit.legal_review_suggested': false,
  'product.regulated': false,
  'product.page_matches_shopify': true,
} as const;

describe('knowledge/policies compila', () => {
  it('as regras do M2 estão carregadas e a versão é o hash do conteúdo', () => {
    expect(config.rules.map((r) => r.id).sort()).toEqual(['POL-PAGE-001', 'POL-PAGE-002']);
    expect(config.denyRules.map((r) => r.id)).toContain('DENY-DELETE');
    expect(config.limits.map((l) => l.id)).toEqual(['LIM-ADS-DAILY']);
    expect(config.escalationActions).toEqual(['ads.activate']);
    expect(config.version).toMatch(/^[0-9a-f]{64}$/);
    expect(loadPolicyConfig().version).toBe(config.version);
  });
});

describe('o que as políticas decidem de verdade', () => {
  it('a página começa em aprovação, mesmo perfeita: o nível de autonomia nasce zerado (INV-011)', () => {
    const d = decide('shopify.publish_page', snapshot({ facts: PERFECT_PAGE }));
    expect(d).toMatchObject({ decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-PAGE-001'] });
    expect(d.approval).toEqual({ expiresInMs: 2 * 86_400_000, maxDefers: 2, push: 'jarvis' });
  });

  it('com o nível alto e tudo perfeito, libera; uma única falha volta para a aprovação', () => {
    const f = snapshot({ autonomy: { 'shopify.publish_page': 3 }, facts: PERFECT_PAGE });
    expect(decide('shopify.publish_page', f).decision).toBe('ALLOW');
    for (const [fact, bad] of [
      ['audit.verdict', 'REWORK'],
      ['audit.issue_count', 1],
      ['audit.claims_ok', false],
      ['audit.html_valid', false],
      ['audit.html_bytes', 61_441],
      ['audit.legal_review_suggested', true],
      ['product.regulated', true],
      ['product.page_matches_shopify', false],
    ] as const) {
      const d = decide('shopify.publish_page', { ...f, facts: { ...PERFECT_PAGE, [fact]: bad } });
      expect(d.decision, fact).toBe('REQUIRE_APPROVAL');
      expect(
        d.failed?.map((c) => c.fact),
        fact,
      ).toEqual([fact]);
    }
  });

  it('a descrição em rascunho libera a partir do nível 2', () => {
    const f = snapshot({ autonomy: { 'shopify.update_description': 2 }, facts: PERFECT_PAGE });
    expect(decide('shopify.update_description', f).decision).toBe('ALLOW');
    expect(
      decide('shopify.update_description', { ...f, autonomy: { 'shopify.update_description': 1 } })
        .decision,
    ).toBe('REQUIRE_APPROVAL');
  });

  it('o que é proibido é negado sem exceção, mesmo no nível máximo', () => {
    for (const action of [
      'products.delete',
      'data.delete',
      'products.delete_all',
      'payments.charge',
      'credentials.rotate',
      'shopify.change_price',
      'orders.refund',
      'shopify.update_theme',
    ]) {
      const d = decide(action, snapshot({ autonomy: { [action]: 4 } }));
      expect(d.decision, action).toBe('DENY');
      expect(d.ruleIds[0], action).toMatch(/^DENY-/);
    }
  });

  it('sem o teto de gasto definido pelo dono, ativar e mudar verba são negados (P-08)', () => {
    for (const action of ['ads.activate', 'ads.budget_change', 'ads.create_paused']) {
      const d = decide(action, snapshot({ facts: { 'account.spend_after_cents': 100 } }));
      expect(d, action).toMatchObject({
        decision: 'DENY',
        ruleIds: ['LIM-ADS-DAILY'],
        limitBreached: 'ads.daily_spend_cap_cents',
      });
    }
    // Pausar reduz risco e não depende de teto: cai na regra padrão (aprovação), não na negativa.
    expect(decide('ads.pause', snapshot()).decision).toBe('REQUIRE_APPROVAL');
  });

  it('o kill switch nível 1 nega ativação mesmo com teto definido', () => {
    const f = snapshot({
      killswitch: { level: 1 },
      limits: { 'ads.daily_spend_cap_cents': 50_000 },
      facts: { 'account.spend_after_cents': 10 },
    });
    expect(decide('ads.activate', f)).toMatchObject({ decision: 'DENY', ruleIds: ['KILL-1'] });
  });
});

describe('arquivo de política inválido derruba o boot com a lista completa', () => {
  const dirWith = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'homefy-pol-'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return dir;
  };

  it('YAML quebrado, fato inexistente e pasta vazia', () => {
    expect(() => loadPolicyConfig(dirWith({}))).toThrow(PolicyLoadError);
    expect(() => loadPolicyConfig(dirWith({ 'a.yaml': 'id: [' }))).toThrow(/YAML inválido/);
    const bad = `id: POL-PAGE-009\nversion: 1.0.0\naction: shopify.publish_page\nmin_level_for_auto: 3\nallow_if:\n  - { fact: product.vibes, op: eq, value: true }\napproval: { expires_in: 2d, max_defers: 2, push: jarvis }\n`;
    try {
      loadPolicyConfig(dirWith({ 'bad.yaml': bad }));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PolicyLoadError);
      expect((error as PolicyLoadError).problems).toEqual([
        'POL-PAGE-009/allow_if[0]: o fato "product.vibes" não existe no catálogo',
      ]);
    }
  });

  it('a versão muda quando o conteúdo muda', () => {
    const a = loadPolicyConfig(
      dirWith({
        'k.yaml': 'id: POL-KILL-001\nversion: 1.0.0\nescalation_actions: [ads.activate]\n',
      }),
    );
    const b = loadPolicyConfig(
      dirWith({
        'k.yaml':
          'id: POL-KILL-001\nversion: 1.0.0\nescalation_actions: [ads.activate, ads.scale]\n',
      }),
    );
    expect(a.version).not.toBe(b.version);
  });
});
