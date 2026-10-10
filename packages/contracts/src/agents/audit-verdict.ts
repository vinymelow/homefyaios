/**
 * `AuditVerdict`: a saída do A5, Auditor, a última barreira antes do cliente. O veredicto segue a regra do agente:
 * BLOCK se há problema em C3, C4, C5, C6, C7 ou C8; REWORK se todo problema se resolve com fatos que já existem; PASS
 * só com zero problemas. O contrato impõe a coerência entre os problemas e o veredicto (um PASS com problema é inválido).
 */
import { z } from 'zod';
import { IsoDateTime } from '../primitives';

const strict = z.strictObject;

export const AUDIT_CHECKS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'] as const;
export const AuditCheck = z.enum(AUDIT_CHECKS);
export type AuditCheck = z.infer<typeof AuditCheck>;

/** Falhar nestas verificações bloqueia: não há reescrita que conserte com os fatos que temos. */
export const BLOCKING_CHECKS: readonly AuditCheck[] = ['C3', 'C4', 'C5', 'C6', 'C7', 'C8'];

export const AuditIssueOutput = strict({
  rule_id: z.string().min(1).max(60),
  check: AuditCheck,
  severity: z.enum(['low', 'medium', 'high', 'block']),
  location: z.string().min(1).max(200),
  quote: z.string().max(200),
  evidence: z.string().max(500),
  fix: z.string().min(1).max(500),
});
export type AuditIssueOutput = z.infer<typeof AuditIssueOutput>;

export const AUDIT_TARGETS = [
  'pdp',
  'product_fields',
  'ad_copy',
  'script',
  'creative',
  'email',
  'sms',
] as const;

export const AuditVerdict = strict({
  target: strict({ type: z.enum(AUDIT_TARGETS), ref: z.string().min(1).max(200) }),
  verdict: z.enum(['PASS', 'REWORK', 'BLOCK']),
  issues: z.array(AuditIssueOutput).max(60),
  legal_review_suggested: z.boolean(),
  checked_at: IsoDateTime,
  inputs_hash: z.string().max(100),
}).superRefine((v, ctx) => {
  const blocking = v.issues.some(
    (i) => i.severity === 'block' || BLOCKING_CHECKS.includes(i.check),
  );
  if (v.verdict === 'PASS' && v.issues.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['verdict'], message: 'PASS exige zero problemas' });
  }
  if (v.verdict === 'REWORK' && v.issues.length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['verdict'],
      message: 'REWORK exige ao menos um problema',
    });
  }
  if (v.verdict === 'REWORK' && blocking) {
    ctx.addIssue({
      code: 'custom',
      path: ['verdict'],
      message: 'problema em C3 a C8 (ou de gravidade block) é BLOCK, não REWORK',
    });
  }
  if (v.verdict === 'BLOCK' && v.issues.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['verdict'], message: 'BLOCK exige dizer o problema' });
  }
});
export type AuditVerdict = z.infer<typeof AuditVerdict>;
