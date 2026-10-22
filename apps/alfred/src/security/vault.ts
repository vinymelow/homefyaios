/**
 * A cifra do cofre de credenciais (ADR-045; IMPLEMENTATION.md §10.11; INV-001, INV-008): uma CAIXA SELADA. A API cifra o segredo com a
 * chave PÚBLICA do processo que vai usá-lo e não consegue mais decifrá-lo; só esse processo tem a chave privada.
 *
 *   segredo ──► chave efêmera X25519 ──ECDH com a pública do destinatário──► HKDF-SHA256 ──► AES-256-GCM
 *
 * O serviço, o campo e a versão entram no dado autenticado (AAD) e na derivação da chave: um texto cifrado movido para outro campo ou
 * outra versão não abre. A chave efêmera é jogada fora; repetir o mesmo segredo dá outro texto cifrado (nonce e chave novos).
 * Nada aqui escreve em log nem devolve o valor em erro: a falha é sempre a mesma frase, sem pistas (INV-008).
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';

const FORMAT = 'homefy-vault-v1';
const SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** O que vai para o banco (`credential_versions`): nada aqui revela o segredo sem a chave privada. */
export interface SealedSecret {
  /** Os 16 primeiros caracteres hexadecimais do SHA-256 da chave pública usada. */
  keyId: string;
  ephemeralPub: Buffer;
  nonce: Buffer;
  /** Texto cifrado com a etiqueta de autenticação no fim. */
  ciphertext: Buffer;
}

export interface VaultSlot {
  service: string;
  field: string;
  version: number;
}

export class VaultError extends Error {
  constructor() {
    // Sem detalhe de propósito: dizer se foi a chave, o campo ou um byte alterado ajuda quem ataca.
    super('não foi possível abrir a credencial');
    this.name = 'VaultError';
  }
}

const b64 = (bytes: Buffer): string => bytes.toString('base64url');

function publicKeyObject(publicKey: string): KeyObject {
  const raw = Buffer.from(publicKey, 'base64url');
  if (raw.length !== KEY_BYTES) throw new VaultError();
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
}

function privateKeyObject(privateKey: string): KeyObject {
  const raw = Buffer.from(privateKey, 'base64url');
  if (raw.length !== KEY_BYTES) throw new VaultError();
  return createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, raw]),
    format: 'der',
    type: 'pkcs8',
  });
}

const rawPublic = (key: KeyObject): Buffer =>
  (key.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-KEY_BYTES);

const rawPrivate = (key: KeyObject): Buffer =>
  (key.export({ format: 'der', type: 'pkcs8' }) as Buffer).subarray(-KEY_BYTES);

/** O contexto autenticado de um campo: amarra o texto cifrado ao serviço, ao campo e à versão. */
const context = (slot: VaultSlot): Buffer =>
  Buffer.from(`${FORMAT}|${slot.service}|${slot.field}|v${slot.version}`, 'utf8');

function deriveKey(shared: Buffer, ephemeralPub: Buffer, slot: VaultSlot): Buffer {
  return Buffer.from(hkdfSync('sha256', shared, ephemeralPub, context(slot), 32));
}

/** Um par de chaves de um processo destinatário (gerado uma vez, fora do repositório; a privada só no ambiente dele). */
export function generateVaultKeyPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { publicKey: b64(rawPublic(publicKey)), privateKey: b64(rawPrivate(privateKey)) };
}

/** A chave pública que corresponde a uma privada (para conferir o par no boot do processo). */
export function publicKeyOf(privateKey: string): string {
  return b64(rawPublic(createPublicKey(privateKeyObject(privateKey))));
}

/** Identifica a chave pública usada, para girar a chave de um processo sem adivinhar qual abre qual versão. */
export function keyIdOf(publicKey: string): string {
  return createHash('sha256')
    .update(Buffer.from(publicKey, 'base64url'))
    .digest('hex')
    .slice(0, 16);
}

/** Os 4 últimos caracteres, só para o dono reconhecer a chave (ADR-045 ponto 1). Segredo curto não mostra nada. */
export function maskLast4(value: string): string {
  return value.length >= 16 ? value.slice(-4) : '';
}

/** Cifra para o destinatário. Quem chama (a API) não guarda o texto claro depois. */
export function sealSecret(input: {
  recipientPublicKey: string;
  slot: VaultSlot;
  plaintext: string;
}): SealedSecret {
  const recipient = publicKeyObject(input.recipientPublicKey);
  const { publicKey: ephemeralPublic, privateKey: ephemeralPrivate } =
    generateKeyPairSync('x25519');
  const ephemeralPub = rawPublic(ephemeralPublic);
  const shared = diffieHellman({ privateKey: ephemeralPrivate, publicKey: recipient });
  const key = deriveKey(shared, ephemeralPub, input.slot);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(context(input.slot));
  const body = Buffer.concat([cipher.update(input.plaintext, 'utf8'), cipher.final()]);
  return {
    keyId: keyIdOf(input.recipientPublicKey),
    ephemeralPub,
    nonce,
    ciphertext: Buffer.concat([body, cipher.getAuthTag()]),
  };
}

/** Abre com a chave privada do processo dono. Qualquer falha é a mesma `VaultError`. */
export function openSecret(input: {
  privateKey: string;
  slot: VaultSlot;
  sealed: SealedSecret;
}): string {
  try {
    const { sealed } = input;
    if (sealed.ciphertext.length <= TAG_BYTES || sealed.ephemeralPub.length !== KEY_BYTES) {
      throw new VaultError();
    }
    const ephemeral = createPublicKey({
      key: Buffer.concat([SPKI_PREFIX, sealed.ephemeralPub]),
      format: 'der',
      type: 'spki',
    });
    const shared = diffieHellman({
      privateKey: privateKeyObject(input.privateKey),
      publicKey: ephemeral,
    });
    const key = deriveKey(shared, sealed.ephemeralPub, input.slot);
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.nonce);
    decipher.setAAD(context(input.slot));
    decipher.setAuthTag(sealed.ciphertext.subarray(-TAG_BYTES));
    return Buffer.concat([
      decipher.update(sealed.ciphertext.subarray(0, -TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new VaultError();
  }
}
