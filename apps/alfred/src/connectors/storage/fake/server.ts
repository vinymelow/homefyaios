/**
 * O R2 FALSO (M5; ADR-041, ponto 11; mesmo desenho do ADR-037): o estado e a lógica de um armazenamento S3 mínimo, sem rede. O serviço
 * `fake-r2` (`service.ts`) o põe atrás de HTTP para a pilha de ponta a ponta. Guarda o objeto inteiro em memória, confere o
 * `sha256` do corpo contra o que o pedido assinou e NÃO tem `DELETE` (INV-006: o arquivo nunca é apagado); uma tentativa de apagar é
 * recusada e fica no registro, para o e2e provar que nunca houve.
 *
 * Dois pares de chaves, como no R2 de verdade (G-106): o de escrita grava e lê, o de leitura só lê. Uma escrita com o par de leitura
 * é `AccessDenied`, então a separação de privilégios do executor e da API é exercitada de ponta a ponta.
 *
 * Só em desenvolvimento e teste (INV-013): nenhuma chave de verdade passa por aqui.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  FAKE_R2_READ_ACCESS_KEY,
  FAKE_R2_READ_SECRET_KEY,
  FAKE_R2_WRITE_ACCESS_KEY,
  FAKE_R2_WRITE_SECRET_KEY,
} from './keys';

export interface FakeR2Object {
  key: string;
  bytes: Uint8Array;
  contentType: string;
  etag: string;
  sha256: string;
  putAt: string;
  putBy: string;
}

export interface FakeR2Request {
  at: string;
  method: string;
  /** O caminho como chegou (`/<bucket>/<chave>`). */
  path: string;
  /** A chave de ACESSO usada (nunca o segredo), se a assinatura conferiu. */
  accessKeyId: string | null;
  status: number;
  /** `x-amz-content-sha256` era `UNSIGNED-PAYLOAD` (o escritor de verdade manda o hash real)? */
  unsignedPayload?: boolean;
}

export interface FakeR2Settings {
  /** Os próximos `PUT` recusados com estes status (S3: 503 `SlowDown`...), antes de guardar nada. */
  failNextPuts: { status: number; times: number }[];
  /** Os próximos N `PUT` são aceitos (200), mas o armazenamento guarda só a METADE dos bytes (a conferência por `head` pega). */
  truncateNextPuts: number;
  /** Espera antes de responder (ms). */
  delayMs: number;
}

export const DEFAULT_R2_SETTINGS: Readonly<FakeR2Settings> = Object.freeze({
  failNextPuts: [] as { status: number; times: number }[],
  truncateNextPuts: 0,
  delayMs: 0,
});

export const FakeR2SettingsPatch = z.strictObject({
  failNextPuts: z
    .array(
      z.strictObject({
        status: z.number().int().min(400).max(599),
        times: z.number().int().min(1).max(50),
      }),
    )
    .max(50)
    .optional(),
  truncateNextPuts: z.number().int().min(0).max(50).optional(),
  delayMs: z.number().int().min(0).max(30_000).optional(),
});
export type FakeR2SettingsPatch = z.infer<typeof FakeR2SettingsPatch>;

export type R2Permission = 'read' | 'write';

export class FakeR2 {
  readonly bucket: string;
  readonly now: () => number;
  settings: FakeR2Settings = structuredClone(DEFAULT_R2_SETTINGS) as FakeR2Settings;
  readonly #objects = new Map<string, FakeR2Object>();
  readonly #requests: FakeR2Request[] = [];

  constructor(options: { bucket: string; now?: () => number }) {
    this.bucket = options.bucket;
    this.now = options.now ?? Date.now;
  }

  /** O segredo de cada chave de acesso conhecida. */
  secretFor(accessKeyId: string): string | undefined {
    if (accessKeyId === FAKE_R2_WRITE_ACCESS_KEY) return FAKE_R2_WRITE_SECRET_KEY;
    if (accessKeyId === FAKE_R2_READ_ACCESS_KEY) return FAKE_R2_READ_SECRET_KEY;
    return undefined;
  }

  permissionOf(accessKeyId: string): R2Permission | null {
    if (accessKeyId === FAKE_R2_WRITE_ACCESS_KEY) return 'write';
    if (accessKeyId === FAKE_R2_READ_ACCESS_KEY) return 'read';
    return null;
  }

  configure(patch: FakeR2SettingsPatch): FakeR2Settings {
    const next = { ...this.settings };
    if (patch.failNextPuts !== undefined)
      next.failNextPuts = patch.failNextPuts.map((f) => ({ ...f }));
    if (patch.truncateNextPuts !== undefined) next.truncateNextPuts = patch.truncateNextPuts;
    if (patch.delayMs !== undefined) next.delayMs = patch.delayMs;
    this.settings = next;
    return this.settings;
  }

  reset(): void {
    this.#objects.clear();
    this.#requests.length = 0;
    this.settings = structuredClone(DEFAULT_R2_SETTINGS) as FakeR2Settings;
  }

  takePutFailure(): number | null {
    const fault = this.settings.failNextPuts[0];
    if (!fault) return null;
    fault.times -= 1;
    if (fault.times <= 0) this.settings.failNextPuts.shift();
    return fault.status;
  }

  takeTruncation(): boolean {
    if (this.settings.truncateNextPuts <= 0) return false;
    this.settings.truncateNextPuts -= 1;
    return true;
  }

  put(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    accessKeyId: string,
    truncate: boolean,
  ): FakeR2Object {
    const stored = truncate
      ? bytes.slice(0, Math.floor(bytes.byteLength / 2))
      : Uint8Array.from(bytes);
    const object: FakeR2Object = {
      key,
      bytes: stored,
      contentType,
      etag: `"${createHash('md5').update(stored).digest('hex')}"`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      putAt: new Date(this.now()).toISOString(),
      putBy: accessKeyId,
    };
    this.#objects.set(key, object);
    return object;
  }

  object(key: string): FakeR2Object | undefined {
    return this.#objects.get(key);
  }

  objects(): FakeR2Object[] {
    return [...this.#objects.values()];
  }

  record(entry: Omit<FakeR2Request, 'at'>): void {
    this.#requests.push({ at: new Date(this.now()).toISOString(), ...entry });
    if (this.#requests.length > 5_000) this.#requests.splice(0, this.#requests.length - 5_000);
  }

  requests(): readonly FakeR2Request[] {
    return this.#requests;
  }
}
