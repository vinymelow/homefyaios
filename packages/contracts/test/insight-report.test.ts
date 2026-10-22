/**
 * `InsightReport` (a saída do A8; ROADMAP T-709; AGENTS-MANUAL §13): a margem fecha em centavos inteiros (INV-010), a auditoria é por contagem
 * e nunca por nota (ADR-038 ponto 5), e o relatório sem auditoria tem os três campos dela em `null`.
 */
import { describe, expect, it } from 'vitest';
import { InsightReport } from '../src/agents';

const report = () => ({
  period: { from: '2026-10-12', to: '2026-10-18', timezone: 'America/Denver' },
  headline: 'Margem positiva, mas o CPA subiu em um produto',
  margin_view: {
    revenue_cents: 100_000,
    cogs_cents: 35_000,
    shipping_cents: 8_000,
    fees_cents: 3_500,
    ad_spend_cents: 30_000,
    contribution_cents: 23_500,
    contribution_pct: 23.5,
    mer: 3.33,
    vs_baseline: '+2,1 pontos contra as 2 semanas anteriores',
  },
  funnel_findings: [
    {
      product: 'Escorredor de silicone',
      stage: 'add_to_cart',
      metric: 'taxa de carrinho',
      value: 4.1,
      baseline: 6.2,
      diagnosis: 'A página não entrega a promessa do anúncio',
      confidence: 'medium',
      action: 'Alinhar o título da página ao do anúncio',
    },
  ],
  creative_findings: [
    {
      ad_or_concept: 'c1',
      state: 'HOOK_FATIGUE',
      evidence: { hook_rate_pct: 18.2, hold_rate_pct: 31, frequency: 2.7 },
      action: 'Trocar só o gancho',
    },
  ],
  customer_findings: [
    { kind: 'question', theme: 'Serve em pia dupla?', count: 7, proposal: 'Entrar no FAQ' },
  ],
  proposed_experiments: [],
  proposed_lessons: [],
  data_gaps: ['Eventos do pixel: falta a exportação do Events Manager'],
  control_findings: null,
  audit_coverage: null,
  opportunities: null,
  owner_note: ['A margem foi de 23,5%.', 'O gancho do c1 cansou.', 'Troque só o gancho do c1.'],
});

describe('InsightReport', () => {
  it('aceita a retro sem auditoria (os três campos da auditoria em null)', () => {
    const result = InsightReport.safeParse(report());
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it('a margem de contribuição precisa fechar em centavos inteiros', () => {
    const bad = report();
    bad.margin_view.contribution_cents = 24_000;
    const result = InsightReport.safeParse(bad);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('não fecha');
    const float = report();
    float.margin_view.revenue_cents = 100_000.5;
    expect(InsightReport.safeParse(float).success).toBe(false);
  });

  it('o fim do período não vem antes do início', () => {
    const bad = report();
    bad.period.to = '2026-10-01';
    expect(InsightReport.safeParse(bad).success).toBe(false);
  });

  it('não existe nota de 0 a 100: campo extra é recusado (ADR-038)', () => {
    expect(InsightReport.safeParse({ ...report(), score: 82 }).success).toBe(false);
  });

  it('exige exatamente três linhas para o dono', () => {
    expect(InsightReport.safeParse({ ...report(), owner_note: ['uma', 'duas'] }).success).toBe(
      false,
    );
  });

  describe('auditoria da conta (ads-meta-audit)', () => {
    const control = (id: string, result: 'pass' | 'fail' | 'unknown' | 'not_applicable') => ({
      control_id: id,
      result,
      severity: 'high' as const,
      confidence: 'medium' as const,
      observation: 'O que foi visto',
      evidence_refs: ['export-eventos.csv'],
      recommendation: result === 'fail' ? 'Corrigir' : null,
    });
    const audited = () => ({
      ...report(),
      control_findings: [
        control('M01', 'pass'),
        control('M-CR1', 'fail'),
        control('H-03', 'unknown'),
      ],
      audit_coverage: {
        pass: 1,
        fail: 1,
        unknown: 1,
        not_applicable: 0,
        status: 'provisional' as const,
        critical_unknowns: ['Diagnóstico do pixel'],
      },
      opportunities: ['Testar o público quente'],
    });

    it('aceita a cobertura que bate com a contagem', () => {
      expect(InsightReport.safeParse(audited()).success).toBe(true);
    });

    it('recusa a cobertura que não bate com os controles', () => {
      const bad = audited();
      bad.audit_coverage.pass = 5;
      expect(InsightReport.safeParse(bad).success).toBe(false);
    });

    it('recusa controle repetido e identificador fora do catálogo', () => {
      const dup = audited();
      dup.control_findings.push(control('M01', 'pass'));
      dup.audit_coverage.pass = 2;
      expect(InsightReport.safeParse(dup).success).toBe(false);
      const unknownId = audited();
      unknownId.control_findings[0] = control('X99', 'pass');
      expect(InsightReport.safeParse(unknownId).success).toBe(false);
      expect(
        InsightReport.safeParse({ ...audited(), control_findings: [control('M41', 'pass')] })
          .success,
      ).toBe(false);
    });

    it('os três campos vêm juntos: só os controles, sem cobertura, é recusado', () => {
      const bad = { ...audited(), audit_coverage: null, opportunities: null };
      expect(InsightReport.safeParse(bad).success).toBe(false);
    });
  });
});
