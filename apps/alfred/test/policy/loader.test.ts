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
  it('as regras do M2, do M3, do M5, do M5a, do M6, do M11 e do M12 estão carregadas e a versão é o hash do conteúdo', () => {
    expect(config.rules.map((r) => r.id).sort()).toEqual([
      'POL-ACTIVATE-001',
      'POL-ADS-001',
      'POL-AGENT-001',
      'POL-ASSETS-001',
      'POL-BUDGET-001',
      'POL-COMPETITORS-001',
      'POL-DRAFT-001',
      'POL-IMAGE-001',
      'POL-KLAVIYO-001',
      'POL-LEARN-001',
      'POL-OUTCOME-001',
      'POL-PAGE-001',
      'POL-PAGE-002',
      'POL-PAUSE-001',
      'POL-REPLY-001',
      'POL-REVERT-001',
      'POL-ROUND-001',
      'POL-SOCIAL-001',
      'POL-SOCIAL-002',
      'POL-TESTCUTOFF-001',
      'POL-VIDEO-001',
    ]);
    expect(config.denyRules.map((r) => r.id)).toContain('DENY-DELETE');
    expect(config.limits.map((l) => l.id)).toEqual([
      'LIM-ADS-DAILY',
      'LIM-ADS-CONCEPT',
      'LIM-AI-VIDEO',
      'LIM-AI-DAILY',
      'LIM-AI-PRODUCT',
      'LIM-SITE-IMAGE',
      'LIM-SITE-DAILY',
      'LIM-SITE-PRODUCT',
      'LIM-AI-DAILY-IMAGE',
      'LIM-AI-PRODUCT-IMAGE',
    ]);
    expect(config.escalationActions).toEqual(['ads.activate', 'ads.create_paused']);
    expect(config.version).toMatch(/^[0-9a-f]{64}$/);
    expect(loadPolicyConfig().version).toBe(config.version);
  });
});

describe('os concorrentes (POL-COMPETITORS-001, ADR-055 §1, T-1209): automático dentro dos limites, cartão do dono fora', () => {
  const within = {
    'research.candidates_ready': true,
    'research.competitors_within_limits': true,
  } as const;
  const competitors = (f: Partial<FactSnapshot> = {}) =>
    evaluate(
      { actionType: 'research.approve_competitors', risk: 'low', moneyAtRiskCents: 0 },
      snapshot({ facts: { 'proposal.money_at_risk_cents': 0, ...within }, ...f }),
      config,
    );

  it('dentro dos limites libera sozinha (ALLOW) e a regra pede aviso ao dono (auto_notice)', () => {
    expect(competitors()).toMatchObject({ decision: 'ALLOW', ruleIds: ['POL-COMPETITORS-001'] });
    expect(config.rules.find((r) => r.id === 'POL-COMPETITORS-001')?.autoNotice).toBe(true);
  });

  it('fora dos limites (mais que o teto, ou algum anunciando há menos, ou sem o dado) volta ao cartão do dono (INV-011)', () => {
    for (const facts of [
      { 'research.candidates_ready': true, 'research.competitors_within_limits': false },
      { 'research.candidates_ready': true }, // sem o dado: nunca se inventa um valor para liberar
    ]) {
      const d = competitors({ facts: { 'proposal.money_at_risk_cents': 0, ...facts } });
      expect(d.decision).toBe('REQUIRE_APPROVAL');
      expect(d.ruleIds).toEqual(['POL-COMPETITORS-001']);
      expect(d.failed?.map((c) => c.fact)).toContain('research.competitors_within_limits');
    }
  });

  it('sem a lista a condição candidates_ready falha e o cartão do dono volta', () => {
    const d = competitors({
      facts: { 'proposal.money_at_risk_cents': 0, 'research.candidates_ready': false },
    });
    expect(d.decision).toBe('REQUIRE_APPROVAL');
    expect(d.failed?.map((c) => c.fact)).toContain('research.candidates_ready');
  });

  it('o cartão (fora dos limites) tem prazo de 2 dias, 2 adiamentos e vai pelo WhatsApp', () => {
    const rule = config.rules.find((r) => r.id === 'POL-COMPETITORS-001');
    expect(rule?.approval).toEqual({ expiresInMs: 2 * 86_400_000, maxDefers: 2, push: 'whatsapp' });
  });

  it('o kill switch no nível 3 nega; no nível 1 (não é anúncio) dentro dos limites ainda libera', () => {
    expect(competitors({ killswitch: { level: 3 } })).toMatchObject({
      decision: 'DENY',
      ruleIds: ['KILL-3'],
    });
    expect(competitors({ killswitch: { level: 1 } }).decision).toBe('ALLOW');
  });
});

describe('a rodada de criativos (POL-ROUND-001, ADR-055 §1, T-1209): automática dentro dos tetos, cartão do dono se o Auditor não passou', () => {
  const ROUND = { 'creative.audit_passed': true } as const;
  const round = (f: Partial<FactSnapshot> = {}) =>
    evaluate(
      { actionType: 'creatives.approve_round', risk: 'low', moneyAtRiskCents: 1260 },
      snapshot({ facts: { 'proposal.money_at_risk_cents': 1260, ...ROUND }, ...f }),
      config,
    );

  it('o Auditor aprovou os roteiros: libera sozinha (ALLOW) e a regra pede aviso ao dono (auto_notice)', () => {
    expect(round()).toMatchObject({ decision: 'ALLOW', ruleIds: ['POL-ROUND-001'] });
    expect(config.rules.find((r) => r.id === 'POL-ROUND-001')?.autoNotice).toBe(true);
  });

  it('o cartão (se precisar do dono) tem prazo de 2 dias, 2 adiamentos e vai pelo WhatsApp', () => {
    const rule = config.rules.find((r) => r.id === 'POL-ROUND-001');
    expect(rule?.approval).toEqual({ expiresInMs: 2 * 86_400_000, maxDefers: 2, push: 'whatsapp' });
  });

  it('os três tetos de dinheiro NÃO se aplicam à rodada (medem vídeo, vídeo a vídeo): sem teto a rodada ainda libera', () => {
    expect(round({ limits: {} }).decision).toBe('ALLOW');
  });

  it('o Auditor não aprovou os roteiros deste brief (ou não há veredicto): a condição falha e o cartão do dono volta (INV-011)', () => {
    for (const facts of [
      { 'creative.audit_passed': false },
      {} as Record<string, never>, // sem o fato: nunca se inventa um valor para liberar
    ]) {
      const d = round({ facts: { 'proposal.money_at_risk_cents': 1260, ...facts } });
      expect(d.decision).toBe('REQUIRE_APPROVAL');
      expect(d.failed?.map((c) => c.fact)).toEqual(['creative.audit_passed']);
    }
  });

  it('o kill switch no nível 3 nega a rodada; no nível 1 (não é escalada) com o Auditor aprovado ainda libera', () => {
    expect(round({ killswitch: { level: 3 } })).toMatchObject({
      decision: 'DENY',
      ruleIds: ['KILL-3'],
    });
    expect(round({ killswitch: { level: 1 } }).decision).toBe('ALLOW');
  });
});

describe('o vídeo (M5, POL-VIDEO-001 e os três tetos de POL-LIMITS-001)', () => {
  const PERFECT_VIDEO = {
    'creative.audit_passed': true,
    'creative.ai_disclosure_ok': true,
    'creative.provider_ok': true,
    'account.ai_spend_after_cents': 126,
    'product.ai_cost_after_micros': 1_260_000,
  } as const;
  const CAPS = {
    'ai.video_max_cents': 600,
    'ai.daily_cap_cents': 4_000,
    'ai.cost_per_product_cap_micros': 50_000_000,
  } as const;
  // Como `loadSnapshot` monta: o dinheiro em risco da proposta também é um fato (o teto por vídeo o observa).
  const video = (f: FactSnapshot, moneyAtRiskCents = 126, cfg: PolicyConfig = config) =>
    evaluate(
      { actionType: 'video.generate', risk: 'low', moneyAtRiskCents },
      { ...f, facts: { 'proposal.money_at_risk_cents': moneyAtRiskCents, ...f.facts } },
      cfg,
    );

  it('com os três tetos definidos e tudo em ordem, libera sozinha, sem cartão; a ação nasce no nível 0 e a regra aceita (INV-011 é dos tetos)', () => {
    expect(video(snapshot({ limits: CAPS, facts: PERFECT_VIDEO }))).toMatchObject({
      decision: 'ALLOW',
      ruleIds: ['POL-VIDEO-001'],
    });
  });

  it('sem nenhum dos tetos definidos pelo dono (P8) o vídeo é NEGADO, um por um, na ordem do arquivo (INV-011)', () => {
    const order: Array<[keyof typeof CAPS, string]> = [
      ['ai.video_max_cents', 'LIM-AI-VIDEO'],
      ['ai.daily_cap_cents', 'LIM-AI-DAILY'],
      ['ai.cost_per_product_cap_micros', 'LIM-AI-PRODUCT'],
    ];
    for (const [missing, id] of order) {
      const { [missing]: _removed, ...others } = CAPS;
      const d = video(snapshot({ limits: others, facts: PERFECT_VIDEO }));
      expect(d, missing).toMatchObject({ decision: 'DENY', ruleIds: [id] });
    }
  });

  it('o teto vale no limite: igual passa, um acima nega; fato de gasto ausente nega (sem dado, sem gasto)', () => {
    const at = (key: string, value: number, fact: string, observed: number) =>
      video(
        snapshot({
          limits: { ...CAPS, [key]: value },
          facts: { ...PERFECT_VIDEO, [fact]: observed },
        }),
      );
    expect(at('ai.daily_cap_cents', 4_000, 'account.ai_spend_after_cents', 4_000).decision).toBe(
      'ALLOW',
    );
    expect(at('ai.daily_cap_cents', 4_000, 'account.ai_spend_after_cents', 4_001).ruleIds).toEqual([
      'LIM-AI-DAILY',
    ]);
    expect(
      at('ai.cost_per_product_cap_micros', 50_000_000, 'product.ai_cost_after_micros', 50_000_001)
        .ruleIds,
    ).toEqual(['LIM-AI-PRODUCT']);
    expect(video(snapshot({ limits: CAPS, facts: PERFECT_VIDEO }), 601).ruleIds).toEqual([
      'LIM-AI-VIDEO',
    ]);
    const { 'account.ai_spend_after_cents': _gone, ...withoutSpend } = PERFECT_VIDEO;
    expect(video(snapshot({ limits: CAPS, facts: withoutSpend })).ruleIds).toEqual([
      'LIM-AI-DAILY',
    ]);
  });

  it('uma condição que falha leva ao dono, uma por uma, com o fato certo na lista', () => {
    for (const fact of [
      'creative.audit_passed',
      'creative.ai_disclosure_ok',
      'creative.provider_ok',
    ] as const) {
      const d = video(snapshot({ limits: CAPS, facts: { ...PERFECT_VIDEO, [fact]: false } }));
      expect(d.decision, fact).toBe('REQUIRE_APPROVAL');
      expect(
        d.failed?.map((c) => c.fact),
        fact,
      ).toEqual([fact]);
      expect(d.approval).toEqual({ expiresInMs: 2 * 86_400_000, maxDefers: 2, push: 'jarvis' });
    }
  });

  it('o kill switch nega o vídeo antes de qualquer teto, e o nível mínimo da regra manda o vídeo ao dono quando sobe', () => {
    expect(
      video(snapshot({ killswitch: { level: 3 }, limits: CAPS, facts: PERFECT_VIDEO })),
    ).toMatchObject({
      decision: 'DENY',
    });
    const strict: PolicyConfig = {
      ...config,
      rules: config.rules.map((r) =>
        r.action === 'video.generate' ? { ...r, minLevelForAuto: 1 } : r,
      ),
    };
    const d = video(snapshot({ limits: CAPS, facts: PERFECT_VIDEO }), 126, strict);
    expect(d.decision).toBe('REQUIRE_APPROVAL');
  });
});

describe('o que as políticas decidem de verdade', () => {
  it('a página começa em aprovação, mesmo perfeita: o nível de autonomia nasce zerado (INV-011)', () => {
    const d = decide('shopify.publish_page', snapshot({ facts: PERFECT_PAGE }));
    expect(d).toMatchObject({ decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-PAGE-001'] });
    // G-84: a página vai ao WhatsApp, na janela do briefing e dentro da cota de 5 por dia
    expect(d.approval).toEqual({ expiresInMs: 2 * 86_400_000, maxDefers: 2, push: 'whatsapp' });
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

  it('M12 (ADR-054 ponto 6) · a descrição em rascunho só libera sozinha DEPOIS do portão de 14 dias (`gate.ads_shadow_passed`), e aí avisa', () => {
    const before = snapshot({ facts: { ...PERFECT_PAGE, 'gate.ads_shadow_passed': false } });
    const closed = decide('shopify.update_description', before);
    expect(closed.decision).toBe('REQUIRE_APPROVAL');
    expect(closed.failed?.map((c) => c.fact)).toEqual(['gate.ads_shadow_passed']);
    // Sem o fato (a chave `ads.shadow_gate_passed` nem existe em `limits`): a condição não vale (INV-011).
    expect(decide('shopify.update_description', snapshot({ facts: PERFECT_PAGE })).decision).toBe(
      'REQUIRE_APPROVAL',
    );
    const after = snapshot({ facts: { ...PERFECT_PAGE, 'gate.ads_shadow_passed': true } });
    expect(decide('shopify.update_description', after).decision).toBe('ALLOW');
    expect(config.rules.find((r) => r.id === 'POL-PAGE-002')?.autoNotice).toBe(true);
  });

  it('M12 (ADR-054 ponto 6) · pausar um anúncio ativo é automático com aviso; reativar continua pedindo o dono', () => {
    const active = snapshot({ facts: { 'entity.is_active': true } });
    expect(decide('ads.pause', active)).toMatchObject({
      decision: 'ALLOW',
      ruleIds: ['POL-PAUSE-001'],
    });
    expect(config.rules.find((r) => r.id === 'POL-PAUSE-001')?.autoNotice).toBe(true);
    // Já pausada (ou sem o dado): nada a pausar sozinho.
    expect(decide('ads.pause', snapshot({ facts: { 'entity.is_active': false } })).decision).toBe(
      'REQUIRE_APPROVAL',
    );
    // Criar o rascunho do produto na loja nunca é automático (POL-DRAFT-001, nível 4; ADR-059), mesmo com a página perfeita, o
    // portão passado e a autonomia das outras ações de página no máximo que elas pedem.
    const draft = snapshot({
      autonomy: { 'shopify.publish_page': 3, 'shopify.update_description': 3 },
      facts: {
        'product.in_store': false,
        'audit.verdict': 'PASS',
        'audit.issue_count': 0,
        'audit.claims_ok': true,
        'audit.html_valid': true,
        'audit.html_bytes': 1000,
        'audit.legal_review_suggested': false,
        'product.regulated': false,
        'gate.ads_shadow_passed': true,
      },
    });
    const draftDecision = decide('shopify.create_draft_product', draft);
    expect(draftDecision.decision).toBe('REQUIRE_APPROVAL');
    expect(draftDecision.ruleIds).toEqual(['POL-DRAFT-001']);
    expect(draftDecision.failed ?? []).toEqual([]);
    // O produto que já existe na loja: a condição aparece como falha no cartão (e anula a aprovação na reavaliação).
    const already = decide(
      'shopify.create_draft_product',
      snapshot({ facts: { ...draft.facts, 'product.in_store': true } }),
    );
    expect(already.decision).toBe('REQUIRE_APPROVAL');
    expect(already.failed?.map((c) => c.fact)).toEqual(['product.in_store']);
    expect(config.rules.find((r) => r.id === 'POL-DRAFT-001')).toMatchObject({
      minLevelForAuto: 4,
      action: 'shopify.create_draft_product',
    });
    // Ativar nunca é automático (POL-ACTIVATE-001, nível 4), mesmo com tudo em ordem e o portão passado.
    const f = snapshot({
      limits: { 'ads.daily_spend_cap_cents': 50_000 },
      facts: {
        'account.spend_after_cents': 1_000,
        'entity.is_paused': true,
        'creative.audit_passed': true,
        'creative.ai_disclosure_ok': true,
        'product.margin_ok': true,
        'gate.ads_shadow_passed': true,
      },
    });
    expect(decide('ads.activate', f).decision).toBe('REQUIRE_APPROVAL');
    expect(config.rules.find((r) => r.id === 'POL-ACTIVATE-001')?.autoNotice).toBeFalsy();
  });

  it('M12 (ADR-054 ponto 6) · o rascunho pausado de anúncios fica atrás do portão: sem ele, cartão; com ele e tudo em ordem, libera e avisa', () => {
    const facts = {
      'account.spend_after_cents': 1_000,
      'plan.daily_budget_cents': 3_000,
      'plan.max_adset_test_budget_cents': 3_000,
      'plan.ok': true,
      'creative.audit_passed': true,
      'creative.ai_disclosure_ok': true,
      'product.margin_ok': true,
    };
    const limits = {
      'ads.daily_spend_cap_cents': 50_000,
      'ads.max_test_budget_per_concept_cents': 7_500,
      'ads.min_daily_budget_per_adset_cents': 1_000,
    };
    const closed = decide('ads.create_paused', snapshot({ limits, facts }));
    expect(closed.decision).toBe('REQUIRE_APPROVAL');
    expect(closed.failed?.map((c) => c.fact)).toContain('gate.ads_shadow_passed');
    const open = decide(
      'ads.create_paused',
      snapshot({ limits, facts: { ...facts, 'gate.ads_shadow_passed': true } }),
    );
    expect(open.decision).toBe('ALLOW');
    expect(config.rules.find((r) => r.id === 'POL-ADS-001')?.autoNotice).toBe(true);
  });

  it('M12 (ADR-054 ponto 6) · o cartão de um resultado terminal nunca é liberado sozinho e cai se a execução já saiu do bloqueio', () => {
    expect(
      decide('product.resolve_outcome', snapshot({ facts: { 'outcome.open': true } })),
    ).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      ruleIds: ['POL-OUTCOME-001'],
    });
    const gone = decide('product.resolve_outcome', snapshot({ facts: { 'outcome.open': false } }));
    expect(gone.decision).toBe('REQUIRE_APPROVAL');
    expect(gone.failed?.map((c) => c.fact)).toEqual(['outcome.open']);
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

describe('reverter uma publicação (POL-REVERT-001, G-65)', () => {
  const OWNER_REVERT = {
    'proposal.origin': 'operator',
    'entity.action_status': 'succeeded',
    'entity.is_latest_action': true,
  } as const;

  it('o dono pedindo, sobre a última ação bem-sucedida: libera sozinha (a passkey da rota já é a aprovação)', () => {
    const d = decide('shopify.revert_page', snapshot({ facts: OWNER_REVERT }));
    expect(d).toMatchObject({ decision: 'ALLOW', ruleIds: ['POL-REVERT-001'] });
  });

  it.each([
    ['um agente propondo', 'proposal.origin', 'agent:A7'],
    ['o orquestrador propondo', 'proposal.origin', 'system'],
    ['um motor propondo', 'proposal.origin', 'engine:E1'],
    ['uma ação que já foi revertida', 'entity.action_status', 'rolled_back'],
    ['uma ação que falhou', 'entity.action_status', 'failed'],
    ['uma ação que não é a última do produto', 'entity.is_latest_action', false],
  ] as const)('%s: exige aprovação, não libera', (_what, fact, bad) => {
    const d = decide('shopify.revert_page', snapshot({ facts: { ...OWNER_REVERT, [fact]: bad } }));
    expect(d.decision).toBe('REQUIRE_APPROVAL');
    expect(d.failed?.map((c) => c.fact)).toEqual([fact]);
  });

  it('sem os fatos da ação (não dá para provar nada), não libera (INV-011)', () => {
    const d = decide('shopify.revert_page', snapshot({ facts: { 'proposal.origin': 'operator' } }));
    expect(d.decision).toBe('REQUIRE_APPROVAL');
    expect(d.failed?.map((c) => c.fact).sort()).toEqual([
      'entity.action_status',
      'entity.is_latest_action',
    ]);
  });

  it('com o kill switch no nível 3 nem a reversão acontece (INV-014)', () => {
    const d = decide(
      'shopify.revert_page',
      snapshot({ killswitch: { level: 3 }, facts: OWNER_REVERT }),
    );
    expect(d).toMatchObject({ decision: 'DENY', ruleIds: ['KILL-3'] });
  });
});

describe('comentário vira DM (POL-SOCIAL-001 e 002; ADR-073)', () => {
  const LINK_OK = {
    'proposal.origin': 'operator',
    'social.post_unlinked': true,
    'social.product_live': true,
  } as const;

  it('ligar um post: sempre o cartão do dono (nível 4), com os fatos em ordem', () => {
    const d = decide('social.link_post', snapshot({ facts: LINK_OK }));
    expect(d).toMatchObject({ decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-SOCIAL-001'] });
    expect(d.failed ?? []).toEqual([]);
  });

  it.each([
    ['post que já tem ligação ativa', 'social.post_unlinked', false],
    ['produto fora da loja', 'social.product_live', false],
    ['um agente propondo', 'proposal.origin', 'agent:A6'],
  ] as const)('%s: a condição falha (a aprovação não vale)', (_what, fact, bad) => {
    const d = decide('social.link_post', snapshot({ facts: { ...LINK_OK, [fact]: bad } }));
    expect(d.decision).toBe('REQUIRE_APPROVAL');
    expect(d.failed?.map((c) => c.fact)).toEqual([fact]);
  });

  it('desligar, pedido do dono, com a ligação ativa: libera sozinho', () => {
    const d = decide(
      'social.unlink_post',
      snapshot({ facts: { 'proposal.origin': 'operator', 'social.link_active': true } }),
    );
    expect(d).toMatchObject({ decision: 'ALLOW', ruleIds: ['POL-SOCIAL-002'] });
  });

  it('desligar sem provar que a ligação está ativa: não libera (INV-011)', () => {
    const d = decide('social.unlink_post', snapshot({ facts: { 'proposal.origin': 'operator' } }));
    expect(d.decision).toBe('REQUIRE_APPROVAL');
  });
});
