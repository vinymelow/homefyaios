/**
 * A rede de segurança do Auditor (INV-019): o veredicto de um modelo é JUNTADO com o que o código enxerga sozinho
 * (`audit/auditor.ts`). O resultado é o pior dos dois: um modelo distraído não derruba um bloqueio que a regra determinística
 * achou, e um achado do modelo que o código não vê (julgamento) continua valendo. O alvo (`ref`) e o hash das entradas vêm do
 * código, porque o modelo não consegue calculá-los.
 */
import { AuditVerdict, BLOCKING_CHECKS } from '@homefy/contracts/agents';
import { isCatalogField } from './catalog-fields';

type Verdict = AuditVerdict['verdict'];
type Issue = AuditVerdict['issues'][number];

const VERDICT_RANK: Record<Verdict, number> = { PASS: 0, REWORK: 1, BLOCK: 2 };
const SEVERITY_RANK: Record<Issue['severity'], number> = { block: 0, high: 1, medium: 2, low: 3 };
const MAX_ISSUES = 60;

const isBlocking = (issue: Issue): boolean =>
  issue.severity === 'block' || BLOCKING_CHECKS.includes(issue.check);

/**
 * Um problema num campo do produto na loja (título, tags...) vale `block`, venha do código ou do modelo: o pipeline não escreve
 * esse campo, e reescrever a página não o conserta (G-74).
 */
const escalated = (issue: Issue): Issue =>
  isCatalogField(issue.location) && issue.severity !== 'block'
    ? { ...issue, severity: 'block' }
    : issue;

export function mergeVerdicts(
  model: AuditVerdict,
  deterministic: AuditVerdict | null,
): AuditVerdict {
  if (!deterministic) return model;
  const unique = new Map<string, Issue>();
  for (const raw of [...deterministic.issues, ...model.issues]) {
    const issue = escalated(raw);
    const key = `${issue.rule_id}|${issue.location}|${issue.quote}`;
    if (!unique.has(key)) unique.set(key, issue);
  }
  const issues = [...unique.values()]
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, MAX_ISSUES);

  const fromIssues: Verdict =
    issues.length === 0 ? 'PASS' : issues.some(isBlocking) ? 'BLOCK' : 'REWORK';
  const verdict: Verdict =
    VERDICT_RANK[fromIssues] >= VERDICT_RANK[model.verdict] ? fromIssues : model.verdict;
  // Um BLOCK do modelo sem achado que o sustente precisa dizer por quê; o contrato exige ao menos um problema.
  const safe: Verdict = verdict === 'BLOCK' && issues.length === 0 ? model.verdict : verdict;

  return AuditVerdict.parse({
    target: deterministic.target,
    verdict: safe,
    issues,
    legal_review_suggested: model.legal_review_suggested || deterministic.legal_review_suggested,
    checked_at: model.checked_at,
    inputs_hash: deterministic.inputs_hash,
  });
}
