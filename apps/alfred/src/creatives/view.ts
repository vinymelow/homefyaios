/**
 * Do banco para a tela (M5, T-510; IMPLEMENTATION.md §11.2 e §13.5): a linha de `creatives` vira o `CreativeView` que o Jarvis e o
 * Alfred validam igual (`@homefy/contracts`). Só leitura e sem regra de negócio. Dois cuidados:
 *
 *  - nada que veio do provedor vira texto aqui: o que o dono lê é o que o Alfred mediu (o `detail` de cada checagem), o roteiro que o A6
 *    escreveu e o Auditor conferiu, ou a frase em português que o próprio Alfred gravou (INV-004);
 *  - a resposta é VALIDADA pelo mesmo schema que o cliente usa: uma linha que o schema não aceita derruba a requisição em vez de
 *    chegar torta à tela (as colunas têm CHECK no banco, então isso só acontece por bug).
 */
import { CreativeCheck, CreativeDetail, CreativeView } from '@homefy/contracts';
import { CreativeScript } from '@homefy/contracts/agents';
import { z } from 'zod';
import { parseVisual, visualSourceOf } from './frame-inspector';

/** As colunas que `toCreativeView` lê, com o título do produto (`p`) e o instante de criação como TEXTO (cursor com microssegundos). */
export const CREATIVE_VIEW_SELECT = `
  c.id, c.product_id, p.title AS product_title, c.name, c.status, c.concept_id, c.hook_id, c.variant,
  c.angle, c.format, c.persona, c.setting, c.proof_type, c.production_mode, c.ai_disclosure, c.ai_label_applied, c.provider,
  c.script, c.estimate_usd_micros::text AS estimate_usd_micros, c.cost_usd_micros::text AS cost_usd_micros,
  c.media_bytes::text AS media_bytes, c.media, c.visual, c.checks, c.checks_passed, c.audit_verdict, c.audit_issues,
  c.rejected_by, c.sample_reason, c.review_decision, c.review_reasons, c.reviewed_at, c.reviewed_via,
  c.failure_code, c.failure_message, c.created_at, c.updated_at,
  to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_text`;

export const CREATIVE_VIEW_FROM = `FROM creatives c JOIN products p ON p.id = c.product_id`;

export interface CreativeRow {
  id: string;
  product_id: string;
  product_title: string | null;
  name: string;
  status: string;
  concept_id: string;
  hook_id: string;
  variant: number;
  angle: string;
  format: string;
  persona: string;
  setting: string;
  proof_type: string;
  production_mode: string;
  ai_disclosure: boolean;
  ai_label_applied: boolean;
  provider: string;
  script: unknown;
  /** `bigint` vem do banco como texto. */
  estimate_usd_micros: string;
  cost_usd_micros: string | null;
  media_bytes: string | null;
  media: unknown;
  visual: unknown;
  checks: unknown;
  checks_passed: boolean | null;
  audit_verdict: string | null;
  audit_issues: unknown;
  rejected_by: string | null;
  sample_reason: string | null;
  review_decision: string | null;
  review_reasons: string[];
  reviewed_at: Date | null;
  reviewed_via: string | null;
  failure_code: string | null;
  failure_message: string | null;
  created_at: Date;
  updated_at: Date;
  created_at_text: string;
}

/** O que a sondagem do MP4 guardou em `creatives.media` e a tela usa. */
const StoredProbe = z.object({
  durationMs: z.number().int().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
  hasAudio: z.boolean(),
});

const AuditIssues = z.array(
  z.object({
    rule_id: z.string(),
    check: z.string(),
    severity: z.enum(['low', 'medium', 'high', 'block']),
    location: z.string(),
    quote: z.string(),
    fix: z.string(),
  }),
);

/** A fala do gancho (a célula da matriz); o gancho só visual não tem fala, e então vale o texto na tela ou a cena. */
function hookLineOf(script: CreativeScript): string {
  const { line, on_screen, visual } = script.hook;
  return [line, on_screen, visual].map((text) => text.trim()).find((text) => text !== '') ?? '';
}

/**
 * `simulated`: o serviço está com conectores falsos (`CONNECTORS_MODE=fake`). Com o provedor falso (`provider: 'fake'`) o vídeo é
 * simulado de qualquer jeito; com a Kling ou o Veo falsos de rede só o modo do serviço diz a verdade (INV-013).
 */
export interface CreativeViewOptions {
  simulated: boolean;
}

export function toCreativeView(row: CreativeRow, options: CreativeViewOptions): CreativeView {
  const script = CreativeScript.parse(row.script);
  const checks = row.checks === null ? [] : z.array(CreativeCheck).parse(row.checks);
  const probe = row.media === null ? null : StoredProbe.parse(row.media);
  const issues = row.audit_issues === null ? null : AuditIssues.parse(row.audit_issues);
  return CreativeView.parse({
    id: row.id,
    productId: row.product_id,
    productTitle: row.product_title,
    name: row.name,
    status: row.status,
    conceptId: row.concept_id,
    hookId: row.hook_id,
    variant: row.variant,
    angle: row.angle,
    format: row.format,
    persona: row.persona,
    setting: row.setting,
    proofType: row.proof_type,
    productionMode: row.production_mode,
    aiDisclosure: row.ai_disclosure,
    aiLabelApplied: row.ai_label_applied,
    provider: row.provider,
    simulated: options.simulated || row.provider === 'fake',
    hookLine: hookLineOf(script),
    lengthSeconds: script.video_brief.length_s,
    estimateUsdMicros: Number(row.estimate_usd_micros),
    costUsdMicros: row.cost_usd_micros === null ? null : Number(row.cost_usd_micros),
    media:
      probe === null || row.media_bytes === null
        ? null
        : {
            bytes: Number(row.media_bytes),
            durationMs: probe.durationMs,
            width: probe.width,
            height: probe.height,
            hasAudio: probe.hasAudio,
          },
    checksPassed: row.checks_passed,
    checks,
    auditVerdict: row.audit_verdict,
    auditIssueCount: issues === null ? null : issues.length,
    rejectedBy: row.rejected_by,
    // O recurso põe o vídeo de volta na revisão sem `sample_reason`: a tela precisa dizer por que ele voltou.
    reviewRequiredReason:
      row.sample_reason ??
      (row.status === 'in_review' && row.review_decision === 'appeal' ? 'appealed' : null),
    reviewReasons: row.review_reasons,
    reviewedAt: row.reviewed_at === null ? null : row.reviewed_at.toISOString(),
    reviewedVia: row.reviewed_via,
    failureCode: row.failure_code,
    failureMessage: row.failure_message,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  });
}

export interface ReviewRow {
  id: string;
  decision: string;
  reasons: string[];
  note: string | null;
  decided_at: Date;
}

export function toCreativeDetail(
  row: CreativeRow,
  reviews: readonly ReviewRow[],
  options: CreativeViewOptions,
): CreativeDetail {
  const script = CreativeScript.parse(row.script);
  const issues = row.audit_issues === null ? [] : AuditIssues.parse(row.audit_issues);
  return CreativeDetail.parse({
    creative: toCreativeView(row, options),
    script: {
      cta: script.concept.cta,
      beats: script.beats.map((beat) => ({
        beat: beat.beat,
        time: beat.time,
        visual: beat.visual,
        spoken: beat.spoken,
        onScreen: beat.on_screen,
        productAction: beat.product_action,
        facts: beat.fact_ids.length,
      })),
      voice: script.video_brief.voice,
      captions: script.video_brief.captions,
      shots: script.video_brief.shots,
      assetsNeeded: script.concept.assets_needed,
    },
    auditIssues: issues.map((issue) => ({
      ruleId: issue.rule_id,
      check: issue.check,
      severity: issue.severity,
      location: issue.location,
      quote: issue.quote.trim() === '' ? null : issue.quote,
      fix: issue.fix,
    })),
    reviews: reviews.map((review) => ({
      id: review.id,
      decision: review.decision,
      reasons: review.reasons,
      note: review.note,
      decidedAt: review.decided_at.toISOString(),
    })),
    visualSource: visualSourceOf(parseVisual(row.visual)),
  });
}
