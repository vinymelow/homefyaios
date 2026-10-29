import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { read, repoFiles } from './fs';
import { error, type CheckResult, type Problem } from './problems';

export const MILESTONES = [
  'M0',
  'M1',
  'M2',
  'M3',
  'M4',
  'M5',
  'M6',
  'M7',
  'M8',
  'M9',
  'M10',
  'M11',
  'M12',
] as const;
const Milestone = z.enum(MILESTONES);
type Milestone = z.infer<typeof Milestone>;

const Mechanism = z.object({
  kind: z.enum(['db', 'test', 'lint', 'eval', 'ci']),
  path: z.string().min(1),
  milestone: Milestone,
  status: z.enum(['present', 'planned']),
});

const Invariant = z.object({
  id: z.string().regex(/^INV-\d{3}$/),
  title: z.string().min(1),
  statement: z.string().min(1),
  source: z.array(z.string().min(1)).min(1),
  mechanisms: z.array(Mechanism).min(1),
});

export const Registry = z.object({
  version: z.literal(1),
  current_milestone: Milestone,
  last_accepted_milestone: Milestone.nullable(),
  invariants: z.array(Invariant).min(1),
});
export type Registry = z.infer<typeof Registry>;

export const REGISTRY_PATH = 'docs/rules/INVARIANTS.yaml';
const ID_IN_TEXT = /INV-\d{3}/g;
const TEST_FILE = /\.(test|spec)\.(ts|tsx)$/;

const rank = (m: Milestone): number => MILESTONES.indexOf(m);

export function loadRegistry(root: string): Registry {
  return Registry.parse(parse(read(root, REGISTRY_PATH)));
}

/**
 * `--fix`: promove a `present` os mecanismos `planned` cujo arquivo já existe e cita a regra.
 * Edição textual linha a linha, para preservar comentários e a formatação do registro.
 * Devolve a lista do que mudou. Nunca promove sem a prova (arquivo existente que cita o ID).
 */
export function promoteDelivered(root: string): string[] {
  const lines = read(root, REGISTRY_PATH).split('\n');
  const changed: string[] = [];
  let current = '';
  let blockPath = ''; // caminho do mecanismo em estilo bloco, visto antes da linha "status:"

  const delivered = (file: string): boolean =>
    current !== '' && existsSync(join(root, file)) && read(root, file).includes(current);

  const next = lines.map((line) => {
    const id = /^\s*- id: (INV-\d{3})\s*$/.exec(line)?.[1];
    if (id) current = id;
    if (/^\s*- /.test(line)) blockPath = '';

    // estilo em linha:  - { kind: test, path: x, milestone: M0, status: planned }
    const flow = /path: ([^,}\s]+).*status: planned/.exec(line);
    if (flow?.[1] && delivered(flow[1])) {
      changed.push(`${current}: ${flow[1]} → present`);
      return line.replace('status: planned', 'status: present');
    }

    // estilo bloco:  path: x  (…)  status: planned
    const path = /^\s*(?:- )?path: (\S+)\s*$/.exec(line)?.[1];
    if (path) blockPath = path;
    if (blockPath && /^\s*status: planned\s*$/.test(line) && delivered(blockPath)) {
      changed.push(`${current}: ${blockPath} → present`);
      return line.replace('planned', 'present');
    }
    return line;
  });

  if (changed.length > 0) writeFileSync(join(root, REGISTRY_PATH), next.join('\n'));
  return changed;
}

export function checkInvariants(root: string): CheckResult {
  const result: CheckResult = { name: 'Invariantes (ADR-025)', problems: [], notes: [] };
  const problems: Problem[] = result.problems;

  let registry: Registry;
  try {
    registry = loadRegistry(root);
  } catch (e) {
    problems.push(
      error(`${REGISTRY_PATH} inválido: ${e instanceof Error ? e.message : String(e)}`),
    );
    return result;
  }

  const { invariants } = registry;
  const accepted = registry.last_accepted_milestone;

  if (accepted && rank(accepted) > rank(registry.current_milestone)) {
    problems.push(
      error(
        `last_accepted_milestone (${accepted}) não pode ser posterior a current_milestone (${registry.current_milestone})`,
      ),
    );
  }

  // IDs únicos e sem buracos: um typo vira erro em vez de uma regra fantasma.
  const seen = new Set<string>();
  invariants.forEach((inv, i) => {
    if (seen.has(inv.id)) problems.push(error(`${inv.id}: ID duplicado`));
    seen.add(inv.id);
    const expected = `INV-${String(i + 1).padStart(3, '0')}`;
    if (inv.id !== expected) {
      problems.push(
        error(`${inv.id}: fora de sequência (esperado ${expected} na posição ${i + 1})`),
      );
    }
  });

  for (const inv of invariants) {
    for (const m of inv.mechanisms) {
      const exists = existsSync(join(root, m.path));
      const cites = exists && read(root, m.path).includes(inv.id);
      if (m.status === 'present') {
        if (!exists) {
          problems.push(
            error(
              `${inv.id}: mecanismo ${m.kind} "${m.path}" está present, mas o arquivo não existe`,
            ),
          );
        } else if (!cites) {
          problems.push(
            error(
              `${inv.id}: "${m.path}" existe mas não cita ${inv.id}; sem a citação não há prova de que ele impõe a regra`,
            ),
          );
        }
      } else {
        if (cites) {
          problems.push(
            error(
              `${inv.id}: "${m.path}" já existe e cita a regra; marque o mecanismo como present`,
            ),
          );
        }
        if (accepted && rank(m.milestone) <= rank(accepted)) {
          problems.push(
            error(
              `${inv.id}: mecanismo prometido para ${m.milestone} (já aceito) não foi entregue: ${m.path}`,
            ),
          );
        }
      }
    }
  }

  // Todo ID citado em testes precisa existir no registro.
  const known = new Set(invariants.map((i) => i.id));
  for (const file of repoFiles(root).filter((f) => TEST_FILE.test(f))) {
    const cited = new Set(read(root, file).match(ID_IN_TEXT) ?? []);
    for (const id of cited) {
      if (!known.has(id))
        problems.push(error(`${file}: cita ${id}, que não existe em ${REGISTRY_PATH}`));
    }
  }

  // Relatório de cobertura.
  let enforced = 0;
  for (const inv of invariants) {
    const present = inv.mechanisms.filter((m) => m.status === 'present').length;
    const planned = inv.mechanisms.length - present;
    const mark = present === 0 ? '○ só intenção' : planned === 0 ? '● imposta' : '◐ parcial';
    if (present > 0) enforced += 1;
    result.notes.push(
      `${inv.id} ${mark.padEnd(14)} ${present} presente(s), ${planned} planejado(s) · ${inv.title}`,
    );
  }
  result.notes.unshift(
    `${invariants.length} invariantes · ${enforced} com ao menos um mecanismo presente · marco atual ${registry.current_milestone}`,
  );
  return result;
}
