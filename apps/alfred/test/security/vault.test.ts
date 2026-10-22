/**
 * A cifra selada do cofre (ADR-045; T-703): a API cifra com a chave PÚBLICA e não consegue decifrar; só o processo dono abre.
 *   INV-001  quem tem só a chave pública (a API) ou a chave de OUTRO processo não abre;
 *   INV-008  o texto cifrado não contém o valor, e a falha nunca diz o porquê nem repete o segredo.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  generateVaultKeyPair,
  keyIdOf,
  maskLast4,
  openSecret,
  publicKeyOf,
  sealSecret,
  VaultError,
  type VaultSlot,
} from '../../src/security/vault';

const SLOT: VaultSlot = { service: 'shopify', field: 'token_write', version: 1 };
// Sorteado a cada execução: nenhum segredo de verdade, nada fixo no arquivo (INV-008).
const SECRET = `tok_${randomBytes(30).toString('base64url')}`;

describe('chaves', () => {
  it('gera pares de 32 bytes e a pública bate com a privada', () => {
    const pair = generateVaultKeyPair();
    expect(Buffer.from(pair.publicKey, 'base64url')).toHaveLength(32);
    expect(Buffer.from(pair.privateKey, 'base64url')).toHaveLength(32);
    expect(publicKeyOf(pair.privateKey)).toBe(pair.publicKey);
    expect(generateVaultKeyPair().publicKey).not.toBe(pair.publicKey);
  });

  it('o identificador da chave é estável, curto e não revela a chave', () => {
    const { publicKey } = generateVaultKeyPair();
    expect(keyIdOf(publicKey)).toMatch(/^[0-9a-f]{16}$/);
    expect(keyIdOf(publicKey)).toBe(keyIdOf(publicKey));
  });
});

describe('ida e volta', () => {
  it('o processo dono abre o que a API selou', () => {
    const owner = generateVaultKeyPair();
    const sealed = sealSecret({
      recipientPublicKey: owner.publicKey,
      slot: SLOT,
      plaintext: SECRET,
    });
    expect(openSecret({ privateKey: owner.privateKey, slot: SLOT, sealed })).toBe(SECRET);
    expect(sealed.keyId).toBe(keyIdOf(owner.publicKey));
    expect(sealed.ephemeralPub).toHaveLength(32);
    expect(sealed.nonce).toHaveLength(12);
  });

  it('segredo com acentos e espaços volta igual', () => {
    const owner = generateVaultKeyPair();
    const plaintext = 'chave com acentuação ç ã e espaço final ';
    const sealed = sealSecret({ recipientPublicKey: owner.publicKey, slot: SLOT, plaintext });
    expect(openSecret({ privateKey: owner.privateKey, slot: SLOT, sealed })).toBe(plaintext);
  });

  it('o mesmo segredo selado duas vezes dá textos cifrados diferentes', () => {
    const owner = generateVaultKeyPair();
    const a = sealSecret({ recipientPublicKey: owner.publicKey, slot: SLOT, plaintext: SECRET });
    const b = sealSecret({ recipientPublicKey: owner.publicKey, slot: SLOT, plaintext: SECRET });
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false);
    expect(a.nonce.equals(b.nonce)).toBe(false);
    expect(a.ephemeralPub.equals(b.ephemeralPub)).toBe(false);
  });
});

describe('INV-008: o que vai para o banco não revela o segredo', () => {
  it('o texto cifrado não contém o valor, nem pedaços dele, em nenhuma codificação', () => {
    const owner = generateVaultKeyPair();
    const sealed = sealSecret({
      recipientPublicKey: owner.publicKey,
      slot: SLOT,
      plaintext: SECRET,
    });
    const blobs = [sealed.ciphertext, sealed.nonce, sealed.ephemeralPub].flatMap((b) => [
      b.toString('utf8'),
      b.toString('hex'),
      b.toString('base64'),
      b.toString('base64url'),
    ]);
    for (const blob of blobs) {
      expect(blob).not.toContain(SECRET);
      expect(blob).not.toContain(SECRET.slice(0, 12));
      expect(blob).not.toContain(Buffer.from(SECRET).toString('hex').slice(0, 24));
    }
  });
});

describe('INV-001: só o dono abre', () => {
  it('a chave de outro processo não abre', () => {
    const owner = generateVaultKeyPair();
    const stranger = generateVaultKeyPair();
    const sealed = sealSecret({
      recipientPublicKey: owner.publicKey,
      slot: SLOT,
      plaintext: SECRET,
    });
    expect(() => openSecret({ privateKey: stranger.privateKey, slot: SLOT, sealed })).toThrow(
      VaultError,
    );
  });

  it('a chave PÚBLICA (a que a API tem) não serve para abrir', () => {
    const owner = generateVaultKeyPair();
    const sealed = sealSecret({
      recipientPublicKey: owner.publicKey,
      slot: SLOT,
      plaintext: SECRET,
    });
    expect(() => openSecret({ privateKey: owner.publicKey, slot: SLOT, sealed })).toThrow(
      VaultError,
    );
  });

  it.each([
    ['outro serviço', { ...SLOT, service: 'meta' }],
    ['outro campo', { ...SLOT, field: 'token_read' }],
    ['outra versão', { ...SLOT, version: 2 }],
  ])('o texto cifrado movido para %s não abre', (_name, other) => {
    const owner = generateVaultKeyPair();
    const sealed = sealSecret({
      recipientPublicKey: owner.publicKey,
      slot: SLOT,
      plaintext: SECRET,
    });
    expect(() => openSecret({ privateKey: owner.privateKey, slot: other, sealed })).toThrow(
      VaultError,
    );
  });

  it.each(['ciphertext', 'nonce', 'ephemeralPub'] as const)(
    'um byte alterado em %s não abre',
    (part) => {
      const owner = generateVaultKeyPair();
      const sealed = sealSecret({
        recipientPublicKey: owner.publicKey,
        slot: SLOT,
        plaintext: SECRET,
      });
      const tampered = { ...sealed, [part]: Buffer.from(sealed[part]) };
      tampered[part][0] = (tampered[part][0] ?? 0) ^ 0xff;
      expect(() =>
        openSecret({ privateKey: owner.privateKey, slot: SLOT, sealed: tampered }),
      ).toThrow(VaultError);
    },
  );

  it('a falha é sempre a mesma frase e nunca repete o segredo nem as chaves', () => {
    const owner = generateVaultKeyPair();
    const stranger = generateVaultKeyPair();
    const sealed = sealSecret({
      recipientPublicKey: owner.publicKey,
      slot: SLOT,
      plaintext: SECRET,
    });
    try {
      openSecret({ privateKey: stranger.privateKey, slot: SLOT, sealed });
      expect.unreachable();
    } catch (error) {
      const text = `${(error as Error).message} ${(error as Error).stack ?? ''}`;
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(stranger.privateKey);
      expect(text).not.toContain(owner.publicKey);
      expect((error as Error).message).toBe('não foi possível abrir a credencial');
    }
  });

  it('chave com tamanho errado e texto cifrado truncado são recusados', () => {
    const owner = generateVaultKeyPair();
    expect(() =>
      sealSecret({ recipientPublicKey: 'curta', slot: SLOT, plaintext: SECRET }),
    ).toThrow(VaultError);
    const sealed = sealSecret({
      recipientPublicKey: owner.publicKey,
      slot: SLOT,
      plaintext: SECRET,
    });
    expect(() =>
      openSecret({
        privateKey: owner.privateKey,
        slot: SLOT,
        sealed: { ...sealed, ciphertext: Buffer.alloc(8) },
      }),
    ).toThrow(VaultError);
  });
});

describe('máscara', () => {
  it('mostra os 4 últimos de um segredo longo e nada de um curto', () => {
    expect(maskLast4(SECRET)).toBe(SECRET.slice(-4));
    expect(maskLast4('curtinho')).toBe('');
    expect(maskLast4('')).toBe('');
  });
});

describe('o gerador de chaves (infra/scripts/vault-keygen.mjs)', () => {
  it('imprime pares que o cofre aceita: cifra com a pública e abre com a privada do mesmo processo, e só com ela', () => {
    const script = fileURLToPath(
      new URL('../../../../infra/scripts/vault-keygen.mjs', import.meta.url),
    );
    const out = execFileSync(process.execPath, [script], { encoding: 'utf8' });
    const value = (name: string): string => new RegExp(`^${name}=(.+)$`, 'm').exec(out)?.[1] ?? '';
    for (const reader of ['EXECUTOR', 'AGENTS', 'SCHEDULER']) {
      const publicKey = value(`VAULT_PUBLIC_KEY_${reader}`);
      const privateKey = value(`VAULT_PRIVATE_KEY_${reader}`);
      expect(publicKeyOf(privateKey)).toBe(publicKey);
      const sealed = sealSecret({ recipientPublicKey: publicKey, slot: SLOT, plaintext: SECRET });
      expect(openSecret({ privateKey, slot: SLOT, sealed })).toBe(SECRET);
    }
    // a saída não repete uma chave privada na seção da API
    const apiSection = out.split('# --- ')[1] ?? '';
    expect(apiSection).not.toContain('VAULT_PRIVATE_KEY');
  });
});
