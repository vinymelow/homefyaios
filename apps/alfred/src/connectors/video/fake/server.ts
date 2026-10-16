/**
 * O provedor de vídeo FALSO (M5; ADR-041, ponto 11; mesmo desenho do ADR-037): o estado e a lógica, sem rede. Os protocolos da Kling e do
 * Veo (`wire-kling.ts`, `wire-veo.ts`) e o provedor em processo (`provider.ts`) são três portas para o MESMO estado, e o serviço
 * `fake-video` (`service.ts`) as põe atrás de HTTP para a pilha de ponta a ponta.
 *
 * O que ele guarda e por quê:
 *  - cada pedido ACEITO é um job e é COBRADO (os segundos entram em `chargedSeconds`), inclusive o que teve a resposta perdida: é assim que
 *    o e2e confere que o Alfred nunca pagou duas vezes pelo mesmo vídeo (G-113). Pedido recusado e job que falha não cobram;
 *  - a consulta CONTA: cada consulta de estado por id avança o job (`pollsToSucceed` respostas "ainda não" e depois "pronto"), sem
 *    relógio, para o teste ser determinístico. A consulta pela referência do cliente (`lookup`) não avança nada;
 *  - defeitos (`defectEvery`, `nextDefects`) entregam um arquivo estragado (formato, proporção, duração, áudio), um vídeo que "mostra"
 *    o produto errado (o manifesto, `manifest.ts`) ou um job que o provedor diz ter falhado.
 *
 * Só em desenvolvimento e teste (INV-013): nenhuma chave de verdade passa por aqui.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFECT_KINDS, type DefectKind } from './defects';
import { mediaFor } from './mp4-variants';

export type FakeProtocol = 'kling' | 'veo' | 'inproc';
export type FakeJobKind = 't2v' | 'i2v' | 'veo' | 'inproc';
export type FakeJobState = 'submitted' | 'processing' | 'succeed' | 'failed';

export interface FakeJob {
  /** O id do job no provedor (`task_id` na Kling; o último trecho do nome da operação no Veo). */
  id: string;
  /** O id do ARQUIVO (o que vai na URL de download). */
  fileId: string;
  protocol: FakeProtocol;
  kind: FakeJobKind;
  clientRef: string | null;
  prompt: string;
  negativePrompt: string | null;
  seconds: number;
  aspect: '9:16' | '16:9' | '1:1';
  images: string[];
  defect: DefectKind | null;
  /** Quantas consultas por id este job já recebeu. */
  polls: number;
  createdAtMs: number;
}

export interface FakeVideoSettings {
  /** Quantas consultas respondem "ainda não" antes de a seguinte responder "pronto" (ou "falhou"). */
  pollsToSucceed: number;
  /** A cada N pedidos aceitos, um vem com defeito; `null`: nunca. */
  defectEvery: number | null;
  /** Os defeitos que `defectEvery` usa, em rodízio. */
  defectKinds: DefectKind[];
  /** Os defeitos dos PRÓXIMOS pedidos, um por pedido (`null` = sem defeito). Gasta antes de `defectEvery`. */
  nextDefects: (DefectKind | null)[];
  /** Os próximos N envios são aceitos (e cobrados), mas a resposta se perde: a falsa derruba a conexão. */
  lostSubmitResponses: number;
  /** Os próximos envios são recusados, sem cobrança, com este status HTTP (e código da Kling). */
  failNextSubmits: { status: number; code?: number; times: number }[];
  /** Espera antes de responder cada chamada de API (ms). */
  delayMs: number;
}

export const DEFAULT_SETTINGS: Readonly<FakeVideoSettings> = Object.freeze({
  pollsToSucceed: 1,
  defectEvery: null,
  defectKinds: ['landscape', 'too_short', 'no_audio'] as DefectKind[],
  nextDefects: [] as (DefectKind | null)[],
  lostSubmitResponses: 0,
  failNextSubmits: [] as { status: number; code?: number; times: number }[],
  delayMs: 0,
});

const DefectKindSchema = z.enum(DEFECT_KINDS);

/** O que o corpo de `POST /__fake/config` e as variáveis de ambiente do serviço podem mudar (só o que vier). */
export const FakeVideoSettingsPatch = z.strictObject({
  pollsToSucceed: z.number().int().min(0).max(50).optional(),
  defectEvery: z.number().int().min(1).max(1_000).nullable().optional(),
  defectKinds: z.array(DefectKindSchema).min(1).max(20).optional(),
  nextDefects: z.array(DefectKindSchema.nullable()).max(500).optional(),
  lostSubmitResponses: z.number().int().min(0).max(50).optional(),
  failNextSubmits: z
    .array(
      z.strictObject({
        status: z.number().int().min(400).max(599),
        code: z.number().int().min(1).max(99_999).optional(),
        times: z.number().int().min(1).max(50),
      }),
    )
    .max(50)
    .optional(),
  delayMs: z.number().int().min(0).max(30_000).optional(),
});
export type FakeVideoSettingsPatch = z.infer<typeof FakeVideoSettingsPatch>;

export interface FakeRequestRecord {
  at: string;
  protocol: FakeProtocol | 'files';
  method: string;
  path: string;
  /** A credencial conferiu? Nunca se guarda a credencial. */
  authorized: boolean;
  status: number;
  /** O corpo de um POST de API (JSON); nunca cabeçalhos. */
  body?: unknown;
}

export interface CreateJobInput {
  protocol: FakeProtocol;
  kind: FakeJobKind;
  clientRef: string | null;
  prompt: string;
  negativePrompt: string | null;
  seconds: number;
  aspect: '9:16' | '16:9' | '1:1';
  images: readonly string[];
}

export interface FakeCounts {
  accepted: number;
  /** Segundos de vídeo cobrados: os jobs aceitos que não são do defeito `provider_failed`. */
  chargedSeconds: number;
  chargedJobs: number;
  failedJobs: number;
  byProtocol: Record<FakeProtocol, number>;
  requests: number;
}

export class FakeVideoServer {
  readonly now: () => number;
  settings: FakeVideoSettings = structuredClone(DEFAULT_SETTINGS) as FakeVideoSettings;
  readonly #jobs = new Map<string, FakeJob>();
  readonly #byRef = new Map<string, string>();
  readonly #byFile = new Map<string, string>();
  readonly #requests: FakeRequestRecord[] = [];
  #accepted = 0;
  #defectsGiven = 0;

  constructor(options: { now?: () => number; settings?: FakeVideoSettingsPatch } = {}) {
    this.now = options.now ?? Date.now;
    if (options.settings) this.configure(options.settings);
  }

  /** Muda só o que vier no `patch`. */
  configure(patch: FakeVideoSettingsPatch): FakeVideoSettings {
    const next = { ...this.settings };
    if (patch.pollsToSucceed !== undefined) next.pollsToSucceed = patch.pollsToSucceed;
    if (patch.defectEvery !== undefined) next.defectEvery = patch.defectEvery;
    if (patch.defectKinds !== undefined) next.defectKinds = [...patch.defectKinds];
    if (patch.nextDefects !== undefined) next.nextDefects = [...patch.nextDefects];
    if (patch.lostSubmitResponses !== undefined)
      next.lostSubmitResponses = patch.lostSubmitResponses;
    if (patch.failNextSubmits !== undefined)
      next.failNextSubmits = patch.failNextSubmits.map((f) => ({ ...f }));
    if (patch.delayMs !== undefined) next.delayMs = patch.delayMs;
    this.settings = next;
    return this.settings;
  }

  reset(): void {
    this.#jobs.clear();
    this.#byRef.clear();
    this.#byFile.clear();
    this.#requests.length = 0;
    this.#accepted = 0;
    this.#defectsGiven = 0;
    this.settings = structuredClone(DEFAULT_SETTINGS) as FakeVideoSettings;
  }

  // --- Pedidos --------------------------------------------------------------------------------------------------------------

  /** Já existe um job com esta referência do cliente (a Kling exige `external_task_id` único)? */
  hasClientRef(clientRef: string): boolean {
    return this.#byRef.has(clientRef);
  }

  /** O próximo envio deve falhar sem cobrar? Gasta uma das falhas programadas. */
  takeSubmitFailure(): { status: number; code: number | undefined } | null {
    const fault = this.settings.failNextSubmits[0];
    if (!fault) return null;
    fault.times -= 1;
    if (fault.times <= 0) this.settings.failNextSubmits.shift();
    return { status: fault.status, code: fault.code };
  }

  /** A resposta deste envio se perde? Gasta uma das perdas programadas. */
  takeLostResponse(): boolean {
    if (this.settings.lostSubmitResponses <= 0) return false;
    this.settings.lostSubmitResponses -= 1;
    return true;
  }

  #nextDefect(): DefectKind | null {
    const queued = this.settings.nextDefects;
    if (queued.length > 0) return queued.shift() ?? null;
    const every = this.settings.defectEvery;
    if (every === null || this.#accepted % every !== 0) return null;
    const kinds = this.settings.defectKinds;
    const kind = kinds[this.#defectsGiven % kinds.length] ?? null;
    this.#defectsGiven += 1;
    return kind;
  }

  create(input: CreateJobInput): FakeJob {
    this.#accepted += 1;
    const id = `${input.protocol === 'kling' ? 'kt' : input.protocol === 'veo' ? 'vo' : 'ip'}-${randomUUID().replaceAll('-', '')}`;
    const job: FakeJob = {
      id,
      fileId: `f${randomUUID().replaceAll('-', '')}`,
      protocol: input.protocol,
      kind: input.kind,
      clientRef: input.clientRef,
      prompt: input.prompt,
      negativePrompt: input.negativePrompt,
      seconds: input.seconds,
      aspect: input.aspect,
      images: [...input.images],
      defect: this.#nextDefect(),
      polls: 0,
      createdAtMs: this.now(),
    };
    this.#jobs.set(job.id, job);
    this.#byFile.set(job.fileId, job.id);
    if (job.clientRef !== null) this.#byRef.set(job.clientRef, job.id);
    return job;
  }

  // --- Consultas ------------------------------------------------------------------------------------------------------------

  job(id: string): FakeJob | undefined {
    return this.#jobs.get(id);
  }

  jobByClientRef(clientRef: string): FakeJob | undefined {
    const id = this.#byRef.get(clientRef);
    return id === undefined ? undefined : this.#jobs.get(id);
  }

  jobByFile(fileId: string): FakeJob | undefined {
    const id = this.#byFile.get(fileId);
    return id === undefined ? undefined : this.#jobs.get(id);
  }

  /** O estado que o job mostra AGORA, sem avançá-lo. */
  stateOf(job: FakeJob): FakeJobState {
    if (job.polls <= this.settings.pollsToSucceed)
      return job.polls <= 1 ? 'submitted' : 'processing';
    return job.defect === 'provider_failed' ? 'failed' : 'succeed';
  }

  /** Uma consulta por id: conta e devolve o estado resultante. */
  advance(job: FakeJob): FakeJobState {
    job.polls += 1;
    return this.stateOf(job);
  }

  /** Já terminou com sucesso (o arquivo existe)? */
  isReady(job: FakeJob): boolean {
    return this.stateOf(job) === 'succeed';
  }

  /** O arquivo do job (com o defeito dele, se houver). Pediu outra proporção que não 9:16: sai deitado, como o provedor entregaria. */
  media(job: FakeJob): Uint8Array {
    return mediaFor(job.seconds, job.defect ?? (job.aspect === '9:16' ? null : 'landscape'));
  }

  jobs(): FakeJob[] {
    return [...this.#jobs.values()];
  }

  // --- Registro e contagem --------------------------------------------------------------------------------------------------

  record(entry: Omit<FakeRequestRecord, 'at'>): void {
    this.#requests.push({ at: new Date(this.now()).toISOString(), ...entry });
    if (this.#requests.length > 5_000) this.#requests.splice(0, this.#requests.length - 5_000);
  }

  requests(): readonly FakeRequestRecord[] {
    return this.#requests;
  }

  counts(): FakeCounts {
    const byProtocol: Record<FakeProtocol, number> = { kling: 0, veo: 0, inproc: 0 };
    let chargedSeconds = 0;
    let chargedJobs = 0;
    let failedJobs = 0;
    for (const job of this.#jobs.values()) {
      byProtocol[job.protocol] += 1;
      if (job.defect === 'provider_failed') {
        failedJobs += 1;
      } else {
        chargedJobs += 1;
        chargedSeconds += job.seconds;
      }
    }
    return {
      accepted: this.#jobs.size,
      chargedSeconds,
      chargedJobs,
      failedJobs,
      byProtocol,
      requests: this.#requests.length,
    };
  }
}
