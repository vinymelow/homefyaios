/**
 * As chaves PÚBLICAS do cofre no ambiente da API (ADR-045; `VAULT_PUBLIC_KEY_EXECUTOR`, `_AGENTS`, `_SCHEDULER`). Não são segredo: só
 * servem para CIFRAR. Quem decifra é o processo dono, com a chave privada que só ele tem (INV-001). Sem a chave pública de um leitor, os
 * campos dele ficam "não gravável" e a tela diz o que falta (INV-011).
 */
import { CREDENTIAL_READERS, type CredentialReader } from '@homefy/contracts';

export type VaultPublicKeys = Partial<Record<CredentialReader, string>>;

const KEY = /^[A-Za-z0-9_-]{43}$/; // 32 bytes em base64url, sem preenchimento

export function loadVaultPublicKeys(
  env: Readonly<Record<string, string | undefined>>,
): VaultPublicKeys {
  const keys: VaultPublicKeys = {};
  const problems: string[] = [];
  for (const reader of CREDENTIAL_READERS) {
    const name = `VAULT_PUBLIC_KEY_${reader.toUpperCase()}`;
    const raw = env[name]?.trim();
    if (raw === undefined || raw === '') continue;
    if (!KEY.test(raw))
      problems.push(`${name} deve ser uma chave pública de 32 bytes em base64url`);
    else keys[reader] = raw;
  }
  if (problems.length > 0)
    throw new Error(`configuração do cofre inválida: ${problems.join('; ')}`);
  return Object.freeze(keys);
}
