/**
 * Regenera `tools.lock.json` a partir do catálogo (`pnpm --filter @homefy/alfred meta:lock`). O arquivo versionado é o que o conector
 * confere no boot; mudar uma ferramenta em `tools.ts` sem regenerar o lock faz o teste de contrato falhar (INV-007). `verified` só vira
 * `true` num pull request revisado, depois de conferir o lock contra o servidor real (portão P1).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { META_MCP_PROTOCOL_VERSION } from './version';
import { expectedLock } from './tools';

const path = fileURLToPath(new URL('./tools.lock.json', import.meta.url));
let verified = false;
let source = 'docs';
try {
  const current = JSON.parse(readFileSync(path, 'utf8')) as { verified?: boolean; source?: string };
  verified = current.verified === true;
  source = current.source ?? source;
} catch {
  // Primeira geração: nasce não verificado.
}
const lock = expectedLock({ verified, source, protocolVersion: META_MCP_PROTOCOL_VERSION });
writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
process.stdout.write(`tools.lock.json: ${Object.keys(lock.tools).length} ferramentas\n`);
