import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { read, repoFiles, sizeOf } from './fs';
import { error, type CheckResult } from './problems';

/** INV-008: nenhum segredo no repositório. Padrões de alta precisão, para não gerar ruído. */
const PATTERNS: { id: string; re: RegExp }[] = [
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { id: 'api-key-sk', re: /\bsk-[A-Za-z0-9]{32,}\b/ },
  { id: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'shopify-token', re: /\bshp(?:at|ss|ca|pa)_[a-f0-9]{32}\b/ },
  { id: 'meta-access-token', re: /\bEAA[A-Za-z0-9]{60,}/ },
  { id: 'age-secret-key', re: /\bAGE-SECRET-KEY-1[A-Z0-9]{50,}/ },
  {
    id: 'private-key-block',
    re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/,
  },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  {
    id: 'hardcoded-credential',
    re: /\b(?:api[_-]?key|secret|token|password|passwd)\b["']?\s*[:=]\s*["']([A-Za-z0-9/+_=.-]{24,})["']/i,
  },
];

/** Nomes de arquivo que nunca devem ser versionados em texto puro. `*.enc` (sops) é permitido. */
const FORBIDDEN_NAMES = [
  /(^|\/)\.env(\.(?!example$).+)?$/,
  /\.pem$/,
  /\.p12$/,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/,
  /(^|\/)keys\.txt$/,
  /\.age-key$/,
  /^infra\/secrets\/[^/]+\.(env|key)$/,
];

const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|zip|gz|mp4|mov)$/i;
const SKIP_FILES = new Set(['pnpm-lock.yaml']);
const MAX_BYTES = 1_000_000;
const PLACEHOLDER = /example|changeme|placeholder|your[-_]|<[^>]+>|\*{3,}|x{8,}/i;

/** Valores sem variedade (aaaaaaaa…) ou com cara de exemplo não são segredo. */
function looksLikeRealSecret(value: string): boolean {
  return new Set(value).size >= 8 && !PLACEHOLDER.test(value);
}

export function checkSecrets(root: string): CheckResult {
  const result: CheckResult = { name: 'Segredos (INV-008)', problems: [], notes: [] };
  const allow = loadAllowlist(root);
  let scanned = 0;

  for (const file of repoFiles(root)) {
    if (allow.some((re) => re.test(file))) continue;

    if (FORBIDDEN_NAMES.some((re) => re.test(file))) {
      result.problems.push(
        error(
          `${file}: arquivo de segredo não pode ser versionado em texto puro (use sops → *.enc)`,
        ),
      );
      continue;
    }
    if (SKIP_EXT.test(file) || SKIP_FILES.has(file) || sizeOf(root, file) > MAX_BYTES) continue;

    scanned += 1;
    const lines = read(root, file).split('\n');
    lines.forEach((line, i) => {
      for (const { id, re } of PATTERNS) {
        const m = re.exec(line);
        if (!m) continue;
        if (id === 'hardcoded-credential' && !looksLikeRealSecret(m[1] ?? '')) continue;
        result.problems.push(error(`${file}:${i + 1}: possível segredo (${id})`));
      }
    });
  }

  result.notes.push(`${scanned} arquivos verificados`);
  return result;
}

/** `tools/secrets-allowlist.json`: { "paths": ["regex", ...] } para falsos positivos revisados. */
function loadAllowlist(root: string): RegExp[] {
  const path = 'tools/secrets-allowlist.json';
  if (!existsSync(join(root, path))) return [];
  const parsed = JSON.parse(read(root, path)) as { paths?: string[] };
  return (parsed.paths ?? []).map((p) => new RegExp(p));
}
