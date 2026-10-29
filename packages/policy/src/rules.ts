/**
 * Regras declarativas (IMPLEMENTATION.md §9.2): arquivos YAML em `knowledge/policies/` viram um `PolicyConfig` validado.
 * Tudo o que dá para errar numa regra é erro NO CARREGAMENTO: fato que não existe, operador que não serve para o tipo,
 * valor do tipo errado, teto que a tabela `limits` não conhece, id repetido, duas regras para a mesma ação. Quem lê o
 * arquivo (e faz o YAML) é o Alfred; este módulo só valida objetos.
 */
import { z } from 'zod';
import { FACT_CATALOG, isFactPath, isLimitKey, typeOfValue, type FactType } from './facts';
import {
  OPERATORS,
  type ApprovalTerms,
  type Condition,
  type DenyRule,
  type FactValue,
  type LimitRule,
  type PolicyConfig,
  type PolicyRule,
} from './types';

const Scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const ActionPattern = z
  .string()
  .regex(/^[a-z*][a-z0-9_.*]*$/, 'tipo de ação inválido (minúsculas, números, _, . e *)');
const ExactAction = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/,
    'a regra cobre um tipo de ação exato (sem curinga)',
  );
const Semver = z.string().regex(/^\d+\.\d+\.\d+$/);
const Duration = z.string().regex(/^[1-9]\d{0,3}(m|h|d)$/, 'prazo como 30m, 4h ou 2d');

const ConditionFile = z.strictObject({
  fact: z.string(),
  op: z.enum(OPERATORS),
  value: z.union([Scalar, z.array(Scalar).min(1), z.strictObject({ limit: z.string() })]),
});

export const RuleFile = z.strictObject({
  id: z.string().regex(/^POL-[A-Z]+-\d{3}$/),
  version: Semver,
  action: ExactAction,
  min_level_for_auto: z.number().int().min(0).max(4),
  allow_if: z.array(ConditionFile),
  approval: z.strictObject({
    expires_in: Duration,
    max_defers: z.number().int().min(0).max(5),
    push: z.enum(['whatsapp', 'jarvis']),
  }),
  /** Liberada sozinha, avisa o dono (M12; ADR-054 ponto 6). Padrão: não avisa (as liberações de IA dentro dos tetos seguem em silêncio). */
  auto_notice: z.boolean().optional(),
});

export const DenyFile = z.strictObject({
  id: z.string().regex(/^POL-DENY-\d{3}$/),
  version: Semver,
  deny: z
    .array(
      z.strictObject({
        id: z.string().regex(/^DENY-[A-Z0-9-]+$/),
        action: ActionPattern,
        reason: z.string().min(1),
      }),
    )
    .min(1),
});

export const LimitsFile = z.strictObject({
  id: z.string().regex(/^POL-LIMITS-\d{3}$/),
  version: Semver,
  limits: z
    .array(
      z.strictObject({
        id: z.string().regex(/^LIM-[A-Z0-9-]+$/),
        key: z.string(),
        applies_to: z.array(ActionPattern).min(1),
        observed: z.string(),
        when_undefined: z.enum(['deny', 'ignore']),
      }),
    )
    .min(1),
});

export const KillFile = z.strictObject({
  id: z.string().regex(/^POL-KILL-\d{3}$/),
  version: Semver,
  escalation_actions: z.array(ActionPattern),
});

const ORDER_OPERATORS: ReadonlySet<string> = new Set(['lt', 'lte', 'gt', 'gte']);
const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
export function parseDuration(text: string): number {
  const n = Number(text.slice(0, -1));
  return n * UNITS[text.slice(-1) as keyof typeof UNITS];
}

export interface CompileResult {
  config: PolicyConfig | null;
  problems: string[];
}

function checkCondition(c: Condition, where: string, problems: string[]): void {
  if (!isFactPath(c.fact)) {
    problems.push(`${where}: o fato "${c.fact}" não existe no catálogo`);
    return;
  }
  const type: FactType = FACT_CATALOG[c.fact];
  const value = c.value;
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    if (type !== 'number')
      problems.push(`${where}: só fato numérico compara com um teto (${c.fact} é ${type})`);
    if (!isLimitKey(value.limit))
      problems.push(`${where}: o teto "${value.limit}" não existe em limits`);
    if (c.op === 'in') problems.push(`${where}: "in" não compara com um teto`);
    return;
  }
  if (c.op === 'in') {
    if (!Array.isArray(value)) problems.push(`${where}: "in" pede uma lista de valores`);
  } else if (Array.isArray(value)) {
    problems.push(`${where}: o operador ${c.op} pede um valor só (lista é para "in")`);
  }
  if (ORDER_OPERATORS.has(c.op) && type !== 'number') {
    problems.push(`${where}: ${c.op} só serve para fato numérico (${c.fact} é ${type})`);
  }
  const values: FactValue[] = Array.isArray(value) ? value : [value as FactValue];
  for (const v of values) {
    const actual = typeOfValue(v);
    if (actual !== type) {
      problems.push(`${where}: ${c.fact} é ${type}, mas o valor ${JSON.stringify(v)} é ${actual}`);
    }
  }
}

/**
 * Valida e junta os arquivos de política num `PolicyConfig`. `version` identifica o conjunto (o Alfred passa o hash do
 * conteúdo dos arquivos). Se houver QUALQUER problema, não há configuração: o processo não sobe com política pela metade.
 */
export function compilePolicy(files: readonly unknown[], version: string): CompileResult {
  const problems: string[] = [];
  const rules: PolicyRule[] = [];
  const denyRules: DenyRule[] = [];
  const limits: LimitRule[] = [];
  const escalationActions: string[] = [];
  const ids = new Set<string>();
  const claim = (id: string): void => {
    if (ids.has(id)) problems.push(`o id ${id} aparece mais de uma vez`);
    ids.add(id);
  };

  files.forEach((raw, index) => {
    const label = `arquivo #${index + 1}${typeof raw === 'object' && raw !== null && 'id' in raw ? ` (${String((raw as { id: unknown }).id)})` : ''}`;
    const record = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const schema =
      'deny' in record
        ? DenyFile
        : 'limits' in record
          ? LimitsFile
          : 'escalation_actions' in record
            ? KillFile
            : RuleFile;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        problems.push(`${label}: ${issue.path.join('.') || '(raiz)'}: ${issue.message}`);
      return;
    }
    const file = parsed.data;
    claim(file.id);
    if ('deny' in file) {
      for (const d of file.deny) {
        claim(d.id);
        denyRules.push({ id: d.id, action: d.action, reason: d.reason });
      }
    } else if ('limits' in file) {
      for (const l of file.limits) {
        claim(l.id);
        const where = `${file.id}/${l.id}`;
        if (!isLimitKey(l.key)) problems.push(`${where}: o teto "${l.key}" não existe em limits`);
        if (!isFactPath(l.observed) || FACT_CATALOG[l.observed] !== 'number') {
          problems.push(
            `${where}: o fato observado "${l.observed}" precisa existir e ser numérico`,
          );
        }
        limits.push({
          id: l.id,
          key: l.key,
          appliesTo: l.applies_to,
          observed: l.observed,
          whenUndefined: l.when_undefined,
        });
      }
    } else if ('escalation_actions' in file) {
      escalationActions.push(...file.escalation_actions);
    } else {
      const conditions = file.allow_if as Condition[];
      conditions.forEach((c, i) => checkCondition(c, `${file.id}/allow_if[${i}]`, problems));
      const approval: ApprovalTerms = {
        expiresInMs: parseDuration(file.approval.expires_in),
        maxDefers: file.approval.max_defers,
        push: file.approval.push,
      };
      if (rules.some((r) => r.action === file.action)) {
        problems.push(`${file.id}: a ação ${file.action} já tem outra regra`);
      }
      rules.push({
        id: file.id,
        version: file.version,
        action: file.action,
        minLevelForAuto: file.min_level_for_auto,
        allowIf: conditions,
        approval,
        autoNotice: file.auto_notice ?? false,
      });
    }
  });

  if (problems.length > 0) return { config: null, problems };
  return { config: { version, rules, denyRules, limits, escalationActions }, problems: [] };
}
