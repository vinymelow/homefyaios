import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { read } from './fs';
import { error, type CheckResult } from './problems';

const ADR_DIR = 'docs/adr';
const FILE = /^ADR-(\d{3})-[a-z0-9-]+\.md$/;
const STATUS = /^(Aceita|Aceita \(travada\)|Proposta|Substituída por ADR-(\d{3}))$/;
const LOCKED_UPTO = 22; // ADR-001 a 022: decisões travadas de IMPLEMENTATION.md §2

export function checkAdrs(root: string): CheckResult {
  const result: CheckResult = { name: 'ADRs', problems: [], notes: [] };
  const dir = join(root, ADR_DIR);
  if (!existsSync(dir)) {
    result.problems.push(error(`${ADR_DIR} não existe`));
    return result;
  }

  const files = readdirSync(dir)
    .filter((f) => FILE.test(f))
    .sort();
  const numbers = files.map((f) => Number(FILE.exec(f)?.[1]));
  const existing = new Set(numbers);

  numbers.forEach((n, i) => {
    if (n !== i + 1) {
      result.problems.push(
        error(`${ADR_DIR}: numeração fora de sequência em ${files[i]} (esperado ${i + 1})`),
      );
    }
  });

  let awaitingOwner = 0;
  for (const [i, file] of files.entries()) {
    const n = numbers[i] ?? 0;
    const text = read(root, `${ADR_DIR}/${file}`);
    const title = /^# ADR-(\d{3}) — .+/.exec(text.split('\n')[0] ?? '');
    if (!title || Number(title[1]) !== n) {
      result.problems.push(
        error(`${file}: o título deve começar com "# ADR-${String(n).padStart(3, '0')} — "`),
      );
    }
    const status = /^- \*\*Status:\*\* (.+)$/m.exec(text)?.[1]?.trim();
    const m = status ? STATUS.exec(status) : null;
    if (!status || !m) {
      result.problems.push(error(`${file}: status ausente ou inválido (${status ?? 'nenhum'})`));
      continue;
    }
    if (status === 'Proposta') awaitingOwner += 1;
    if (m[2] && !existing.has(Number(m[2]))) {
      result.problems.push(error(`${file}: substituída por ADR-${m[2]}, que não existe`));
    }
    if (n <= LOCKED_UPTO && status !== 'Aceita (travada)' && !status.startsWith('Substituída')) {
      result.problems.push(
        error(
          `${file}: ADR travada (≤ ${LOCKED_UPTO}) só pode estar "Aceita (travada)" ou "Substituída por ADR-nnn"`,
        ),
      );
    }
  }

  const readme = existsSync(join(dir, 'README.md')) ? read(root, `${ADR_DIR}/README.md`) : '';
  if (!readme) result.problems.push(error(`${ADR_DIR}/README.md (índice) não existe`));
  for (const file of files) {
    if (!readme.includes(`(${file})`))
      result.problems.push(error(`${ADR_DIR}/README.md não indexa ${file}`));
  }
  for (const link of readme.matchAll(/\((ADR-\d{3}-[a-z0-9-]+\.md)\)/g)) {
    if (!files.includes(link[1] ?? ''))
      result.problems.push(error(`${ADR_DIR}/README.md aponta para ${link[1]}, que não existe`));
  }

  result.notes.push(`${files.length} ADRs · ${awaitingOwner} aguardando o dono`);
  return result;
}
