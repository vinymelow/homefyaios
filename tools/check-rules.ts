/**
 * `pnpm check:rules` — a constituição do projeto como código (ADR-025).
 * Falha (exit 1) quando uma regra prometida perde o mecanismo que a impõe, quando as ADRs saem de
 * sequência, quando o pacote de agentes deixa de ser somente-leitura ou quando um segredo é versionado.
 */
import { resolve } from 'node:path';
import { checkAdrs } from './lib/adrs';
import { checkAgentPackage } from './lib/agent-package';
import { checkInvariants, promoteDelivered } from './lib/invariants';
import { errorsOf } from './lib/problems';
import { checkSecrets } from './lib/secrets-scan';
import { checkVendorClaudeAds } from './lib/vendor';

const root = resolve(import.meta.dirname, '..');
const verbose = process.argv.includes('--verbose');

if (process.argv.includes('--fix')) {
  const promoted = promoteDelivered(root);
  console.log(
    promoted.length
      ? `registro atualizado:\n  ${promoted.join('\n  ')}`
      : 'registro já está em dia',
  );
}

const results = [
  checkInvariants(root),
  checkAdrs(root),
  checkAgentPackage(root),
  checkVendorClaudeAds(root),
  checkSecrets(root),
];

let failed = false;
for (const r of results) {
  const errors = errorsOf(r);
  const warnings = r.problems.length - errors.length;
  console.log(
    `\n${errors.length ? '✗' : '✓'} ${r.name}${warnings ? ` · ${warnings} aviso(s)` : ''}`,
  );
  for (const note of verbose ? r.notes : r.notes.slice(0, 1)) console.log(`    ${note}`);
  for (const p of r.problems)
    console.log(`  ${p.level === 'error' ? 'ERRO ' : 'AVISO'} ${p.message}`);
  if (errors.length) failed = true;
}

console.log(failed ? '\ncheck:rules FALHOU' : '\ncheck:rules ok');
process.exit(failed ? 1 : 0);
