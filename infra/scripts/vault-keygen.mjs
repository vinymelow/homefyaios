#!/usr/bin/env node
/**
 * Gera os pares de chaves do cofre de credenciais (M7; ADR-045; IMPLEMENTATION.md §10.11): um par por processo que decifra (executor,
 * agentes e agendador). A chave PÚBLICA vai no ambiente da API (só serve para cifrar); a PRIVADA vai SÓ no ambiente do próprio processo
 * e nunca no repositório nem na API (INV-001, INV-008). Mesmo formato de `apps/alfred/src/security/vault.ts` (X25519, 32 bytes, base64url).
 *
 *   node infra/scripts/vault-keygen.mjs                # imprime o que colocar em cada .env (nada é gravado)
 *
 * A chave privada do executor abre TODAS as credenciais de escrita do cofre: guarde-a como guarda um token de escrita (sops/age em
 * staging e produção, `infra/secrets/README.md`).
 */
import { generateKeyPairSync } from 'node:crypto';

const readers = ['executor', 'agents', 'scheduler'];
const env = { api: [], executor: [], agents: [], scheduler: [] };

for (const reader of readers) {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  const priv = privateKey
    .export({ format: 'der', type: 'pkcs8' })
    .subarray(-32)
    .toString('base64url');
  env.api.push(`VAULT_PUBLIC_KEY_${reader.toUpperCase()}=${pub}`);
  env[reader].push(`VAULT_PRIVATE_KEY_${reader.toUpperCase()}=${priv}`);
}

const out = [];
for (const [file, lines] of Object.entries(env)) {
  out.push(`# --- infra/secrets/${file}.env ---`, ...lines, '');
}
process.stdout.write(`${out.join('\n')}\n`);
