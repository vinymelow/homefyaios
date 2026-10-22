/**
 * `InsightReport`: a saída do A8, Analista de Insights (AGENTS-MANUAL §13; IMPLEMENTATION.md §8.6; ROADMAP T-709). As chaves seguem a ficha
 * do agente (`.claude/agents/a8-insights-analyst.md`, bloco `<output>`), mais `owner_note`: as três linhas em português para o dono, que a
 * ficha pede depois do JSON e que aqui são parte do contrato (INV-005: a saída é UM JSON validado).
 *
 * O contrato impõe o que dá para conferir sem ler o conteúdo: a margem de contribuição fecha em centavos inteiros (INV-010), a cobertura da
 * auditoria bate com a contagem dos controles e não existe nota de 0 a 100 (ADR-038 ponto 5; `strictObject` recusa um campo `score`).
 * O que depende de fora (o número vir de uma ferramenta, a lição ter mais de um dia de evidência) é do validador de domínio do runtime.
 */
import { z } from 'zod';

const strict = z.strictObject;

const Text = z.string().min(1).max(600);
const Cents = z.number().int().safe();

export const INSIGHT_CONFIDENCE = ['low', 'medium', 'high'] as const;
export const InsightConfidence = z.enum(INSIGHT_CONFIDENCE);

/** Os estados de fadiga da skill `fatigue-diagnosis`. */
export const FATIGUE_STATES = [
  'HEALTHY',
  'HOOK_FATIGUE',
  'CONCEPT_FATIGUE',
  'AUDIENCE_FATIGUE',
  'AUCTION_PRESSURE',
  'LEARNING',
  'NOT_ENOUGH_DATA',
] as const;
export const FatigueState = z.enum(FATIGUE_STATES);
export type FatigueState = z.infer<typeof FatigueState>;

/** As etapas do funil da skill `funnel-diagnosis` (do anúncio à compra). */
export const FUNNEL_STAGES = [
  'ad_click',
  'landing_view',
  'add_to_cart',
  'checkout',
  'purchase',
] as const;
export const FunnelStage = z.enum(FUNNEL_STAGES);

export const LESSON_SCOPES = ['product', 'category', 'store'] as const;
export const LessonScope = z.enum(LESSON_SCOPES);

export const CUSTOMER_SIGNAL_KINDS = ['question', 'complaint', 'return', 'review'] as const;

/** Os identificadores de `knowledge/frameworks/meta-audit-controls.md`: M01 a M40, M-CR1 a M-CR4, M-ST1, M-ST2, M-AT1 e H-01 a H-10. */
export const CONTROL_ID = /^(M(0[1-9]|[1-3]\d|40)|M-CR[1-4]|M-ST[12]|M-AT1|H-(0[1-9]|10))$/;
export const CONTROL_RESULTS = ['pass', 'fail', 'unknown', 'not_applicable'] as const;
export const AUDIT_STATUSES = ['graded', 'provisional', 'insufficient_evidence'] as const;

const Evidence = z.record(
  z.string().min(1).max(60),
  z.union([z.string().max(300), z.number().finite(), z.boolean(), z.null()]),
);

export const MarginView = strict({
  revenue_cents: Cents,
  cogs_cents: Cents,
  shipping_cents: Cents,
  fees_cents: Cents,
  ad_spend_cents: Cents,
  contribution_cents: Cents,
  /** Razão, não dinheiro (INV-010 só vale para valores em dólar). */
  contribution_pct: z.number().finite(),
  /** Receita total sobre gasto de anúncio; `null` sem gasto. */
  mer: z.number().finite().nullable(),
  vs_baseline: Text,
});

export const FunnelFinding = strict({
  product: z.string().min(1).max(200),
  stage: FunnelStage,
  metric: z.string().min(1).max(100),
  value: z.number().finite(),
  /** `null` quando o produto ainda não tem linha de base própria (a ficha manda dizer "dados insuficientes"). */
  baseline: z.number().finite().nullable(),
  diagnosis: Text,
  confidence: InsightConfidence,
  action: Text,
});

export const CreativeFinding = strict({
  ad_or_concept: z.string().min(1).max(200),
  state: FatigueState,
  evidence: Evidence,
  action: Text,
});

export const CustomerFinding = strict({
  kind: z.enum(CUSTOMER_SIGNAL_KINDS),
  theme: Text,
  count: z.number().int().min(1).safe(),
  /** FAQ, mudança de página ou nada ainda. */
  proposal: Text,
});

export const ProposedExperiment = strict({
  hypothesis: Text,
  change: Text,
  metric: z.string().min(1).max(200),
  min_sample: z.string().min(1).max(300),
  duration_days: z.number().int().min(1).max(90),
  decision_rule: Text,
});

export const ProposedLesson = strict({
  lesson: Text,
  scope: LessonScope,
  confidence: InsightConfidence,
  evidence: Text,
});

export const ControlFinding = strict({
  control_id: z.string().regex(CONTROL_ID),
  result: z.enum(CONTROL_RESULTS),
  severity: z.enum(['critical', 'high', 'medium', 'info']),
  confidence: z.enum(['high', 'medium', 'low', 'none']),
  observation: Text,
  evidence_refs: z.array(z.string().min(1).max(300)).max(20),
  recommendation: Text.nullable(),
});

/** A cobertura é por CONTAGEM: não existe nota de 0 a 100 (ADR-038 ponto 5). */
export const AuditCoverage = strict({
  pass: z.number().int().min(0).safe(),
  fail: z.number().int().min(0).safe(),
  unknown: z.number().int().min(0).safe(),
  not_applicable: z.number().int().min(0).safe(),
  status: z.enum(AUDIT_STATUSES),
  critical_unknowns: z.array(z.string().min(1).max(300)).max(40),
});

export const InsightReport = strict({
  period: strict({
    from: z.iso.date(),
    to: z.iso.date(),
    timezone: z.string().min(1).max(64),
  }),
  headline: Text,
  margin_view: MarginView,
  funnel_findings: z.array(FunnelFinding).max(40),
  creative_findings: z.array(CreativeFinding).max(60),
  customer_findings: z.array(CustomerFinding).max(40),
  proposed_experiments: z.array(ProposedExperiment).max(10),
  proposed_lessons: z.array(ProposedLesson).max(10),
  data_gaps: z.array(Text).max(30),
  /** Só quando uma auditoria da conta da Meta foi pedida (`ads-meta-audit`); os três vêm juntos e são `null` sem auditoria (o esquema do modelo exige todo campo). */
  control_findings: z.array(ControlFinding).max(80).nullable(),
  audit_coverage: AuditCoverage.nullable(),
  opportunities: z.array(Text).max(20).nullable(),
  /** Três linhas em português para o dono: o que aconteceu, por quê e o que fazer (curtas e escaneáveis). */
  owner_note: z.array(Text).length(3),
}).superRefine((report, ctx) => {
  const m = report.margin_view;
  const expected =
    m.revenue_cents - m.cogs_cents - m.shipping_cents - m.fees_cents - m.ad_spend_cents;
  if (m.contribution_cents !== expected) {
    ctx.addIssue({
      code: 'custom',
      message: `a margem de contribuição não fecha: receita menos custos dá ${expected} centavos`,
      path: ['margin_view', 'contribution_cents'],
    });
  }
  if (Date.parse(report.period.to) < Date.parse(report.period.from)) {
    ctx.addIssue({
      code: 'custom',
      message: 'o fim do período vem antes do início',
      path: ['period', 'to'],
    });
  }

  const hasAudit = [report.control_findings, report.audit_coverage, report.opportunities].map(
    (field) => field !== null,
  );
  if (hasAudit.some(Boolean) && !hasAudit.every(Boolean)) {
    ctx.addIssue({
      code: 'custom',
      message:
        'control_findings, audit_coverage e opportunities vêm juntos, só quando uma auditoria foi pedida; sem auditoria os três são null',
      path: ['audit_coverage'],
    });
  }
  if (report.control_findings && report.audit_coverage) {
    const ids = new Set<string>();
    const counts = { pass: 0, fail: 0, unknown: 0, not_applicable: 0 };
    report.control_findings.forEach((finding, i) => {
      if (ids.has(finding.control_id)) {
        ctx.addIssue({
          code: 'custom',
          message: `controle repetido: ${finding.control_id}`,
          path: ['control_findings', i, 'control_id'],
        });
      }
      ids.add(finding.control_id);
      counts[finding.result] += 1;
    });
    for (const result of CONTROL_RESULTS) {
      if (report.audit_coverage[result] !== counts[result]) {
        ctx.addIssue({
          code: 'custom',
          message: `a cobertura diz ${report.audit_coverage[result]} em "${result}" e os controles somam ${counts[result]}`,
          path: ['audit_coverage', result],
        });
      }
    }
  }
});
export type InsightReport = z.infer<typeof InsightReport>;
