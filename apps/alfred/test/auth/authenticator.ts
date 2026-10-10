/**
 * Autenticador WebAuthn em software, para testar o servidor com criptografia de verdade (sem simular a biblioteca):
 * gera um par de chaves ES256 (P-256), monta `authenticatorData` e `attestationObject` (CBOR) e ASSINA o desafio
 * como um aparelho faria. Os testes de navegador (T-008) usam o autenticador virtual do Chromium; estes aqui
 * cobrem as regras do servidor, inclusive os caminhos de ataque (origem errada, assinatura adulterada, contador
 * que volta, verificação de usuário ausente).
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@homefy/contracts';
import { isoCBOR } from '@simplewebauthn/server/helpers';

const b64u = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
/** CBOR com mapas do JavaScript (a biblioteca tipa o parâmetro de forma restrita demais para chaves inteiras). */
const cbor = (value: unknown): Buffer =>
  Buffer.from(isoCBOR.encode(value as Parameters<typeof isoCBOR.encode>[0]));
const sha256 = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest();

// Bits do campo "flags" do authenticatorData.
const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;

export interface AuthenticatorOptions {
  rpId: string;
  origin: string;
  /** `false` simula um aparelho que não verificou o usuário (sem biometria/PIN). Padrão: `true`. */
  userVerified?: boolean;
  /** Passkey sincronizada (iCloud, Google): liga os bits "elegível a backup" e "com backup". */
  multiDevice?: boolean;
  /** `zero`: o contador fica sempre 0 (Apple e Google fazem isso). `increment`: sobe a cada uso. */
  counterMode?: 'increment' | 'zero';
}

export interface Tamper {
  /** Origem escrita no clientDataJSON. */
  origin?: string;
  /** RP ID usado no hash do authenticatorData. */
  rpId?: string;
  /** Desafio assinado (em vez do recebido). */
  challenge?: string;
  /** Inverte um bit da assinatura. */
  corruptSignature?: boolean;
  /** Força este valor de contador. */
  counter?: number;
}

export class SoftwareAuthenticator {
  readonly credentialId = randomBytes(32);
  counter = 0;
  /** Pode ser mudado depois do registro: simula um aparelho que deixou de verificar o usuário. */
  userVerified: boolean;
  readonly #opts: Required<AuthenticatorOptions>;
  readonly #privateKey: KeyObject;
  readonly #x: Buffer;
  readonly #y: Buffer;

  constructor(options: AuthenticatorOptions) {
    this.#opts = { userVerified: true, multiDevice: false, counterMode: 'increment', ...options };
    this.userVerified = this.#opts.userVerified;
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.#privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    this.#x = Buffer.from(jwk.x as string, 'base64url');
    this.#y = Buffer.from(jwk.y as string, 'base64url');
  }

  get id(): string {
    return b64u(this.credentialId);
  }

  #flags(extra = 0): number {
    return UP | extra | (this.userVerified ? UV : 0) | (this.#opts.multiDevice ? BE | BS : 0);
  }

  /** O registro informa contador 0; cada asserção sobe 1 (a menos que o aparelho seja do tipo "sempre 0"). */
  #counterBytes(tamper: Tamper, isAssertion: boolean): Buffer {
    let value = 0;
    if (isAssertion && this.#opts.counterMode === 'increment') {
      this.counter += 1;
      value = this.counter;
    }
    const buf = Buffer.alloc(4);
    buf.writeUInt32BE(tamper.counter ?? value);
    return buf;
  }

  /** Resposta de `navigator.credentials.create()` para o desafio recebido. */
  createCredential(challenge: string, tamper: Tamper = {}): RegistrationResponseJSON {
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: tamper.challenge ?? challenge,
        origin: tamper.origin ?? this.#opts.origin,
        crossOrigin: false,
      }),
    );
    const coseKey = cbor(
      new Map<number, number | Uint8Array>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, this.#x],
        [-3, this.#y],
      ]),
    );
    const credentialIdLength = Buffer.alloc(2);
    credentialIdLength.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([
      sha256(tamper.rpId ?? this.#opts.rpId),
      Buffer.from([this.#flags(AT)]),
      this.#counterBytes(tamper, false),
      Buffer.alloc(16), // AAGUID
      credentialIdLength,
      this.credentialId,
      coseKey,
    ]);
    const attestationObject = cbor(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientDataJSON),
        attestationObject: b64u(attestationObject),
        transports: ['internal'],
      },
    };
  }

  /** Resposta de `navigator.credentials.get()` para o desafio recebido. */
  getAssertion(challenge: string, tamper: Tamper = {}): AuthenticationResponseJSON {
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: tamper.challenge ?? challenge,
        origin: tamper.origin ?? this.#opts.origin,
        crossOrigin: false,
      }),
    );
    const authData = Buffer.concat([
      sha256(tamper.rpId ?? this.#opts.rpId),
      Buffer.from([this.#flags()]),
      this.#counterBytes(tamper, true),
    ]);
    const signature = sign(
      'sha256',
      Buffer.concat([authData, sha256(clientDataJSON)]),
      this.#privateKey,
    );
    if (tamper.corruptSignature)
      signature[signature.length - 1] = (signature[signature.length - 1] ?? 0) ^ 0x01;
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientDataJSON),
        authenticatorData: b64u(authData),
        signature: b64u(signature),
        userHandle: b64u(Buffer.from('homefy-operator-1')),
      },
    };
  }
}
