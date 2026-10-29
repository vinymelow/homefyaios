/**
 * O provedor de vídeo `dreamina` (M11, T-1110; ADR-050 pontos 1, 4, 5 e 6; IMPLEMENTATION.md §8.8): o Seedance pela CLI oficial, só no
 * `alfred-executor` (INV-001). O X5 o usa pela mesma porta da Kling e do Veo (`VideoProvider`), com o fluxo de crédito da Dreamina:
 *
 *   1. ids ESTÁVEIS derivados da referência do vídeo (`ids.ts`): canvas, nó, fotos e envio são os mesmos a cada tentativa (INV-003);
 *   2. `canvas create` e `resource upload --source-url` (as fotos reais do produto, baixadas pela própria Dreamina; ADR-050 ponto 6);
 *   3. `node create video` com o pedido montado no método novo (`prompt.ts`), `m2v` com as fotos ou `t2v` sem elas;
 *   4. `node quote` (grátis): o orçamento em créditos vira micro-dólares pelo preço por crédito do dono (INV-010) e é comparado com o máximo
 *      aprovado (a estimativa que a política conferiu contra os tetos P8). Acima dele: `over_ceiling`, nada gerado nem cobrado (INV-011);
 *   5. `node confirm --credit-ceiling` com o MÁXIMO APROVADO em créditos: o servidor recusa rodar se o preço subir acima dele;
 *   6. `node run --submit-id` com o envio estável e o token (que nunca sai da memória, INV-008). Antes, uma marca no volume privado diz que o
 *      envio PODE ter chegado;
 *   7. `poll` = `operation wait <submitId> --timeout 0`; `fetch` = `resource download` para o volume privado, conferindo tamanho, hash e MP4.
 *
 * A retomada (`lookup`) nunca reenvia às cegas: sem a marca, nada foi enviado (reenviar com o mesmo id é seguro); com a marca, consulta a
 * operação pelo MESMO `submitId` e só aceita reenviar quando a própria Dreamina diz que o envio não existe e pode ser refeito
 * (`resubmittable`). Qualquer dúvida é `submission_unknown`: o vídeo termina sem reenviar e o dono decide (G-113).
 *
 * Tudo o que a CLI devolve é dado NÃO confiável (INV-004): nenhum texto dela entra nas mensagens.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import type { ProviderConfig } from '../../../creatives/video-providers';
import { estimateVideoCost } from '../pricing';
import { VideoProviderError, type VideoProviderErrorReason } from '../errors';
import type { Estimate, PollResult, VideoAsset, VideoJob, VideoProvider } from '../types';
import { dreaminaIds, formatJobRef, parseJobRef, type DreaminaJobRef } from './ids';
import { bindReferences, REF_TOKEN } from './prompt';
import {
  CanvasCreateData,
  NodeConfirmData,
  NodeCreateData,
  NodeQuoteData,
  NodeRunData,
  OperationData,
  ResourceDownloadData,
  ResourceUploadData,
  type CliError,
  type OperationData as OperationDataT,
} from './schemas';
import { DreaminaCliFailure, type CliResult, type DreaminaCli } from './writer-cli';

const PROVIDER = 'dreamina';

const SUCCEEDED = new Set(['succeeded', 'success', 'completed', 'complete', 'done', 'finished']);
const FAILED = new Set([
  'failed',
  'failure',
  'rejected',
  'cancelled',
  'canceled',
  'expired',
  'error',
]);

/** O estado da CLI (vocabulário dela, sem caixa) no do Alfred. */
export function operationState(state: string): 'running' | 'succeeded' | 'failed' {
  const s = state.toLowerCase();
  if (SUCCEEDED.has(s)) return 'succeeded';
  if (FAILED.has(s)) return 'failed';
  return 'running';
}

/** O nome do canvas e do nó: a CLI recusa alguns caracteres (o `+` deu `service.2` em 28/10). */
export function safeTitle(text: string): string {
  const cleaned = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9 ._-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 100)
    .trim();
  return cleaned === '' ? 'Homefy video' : cleaned;
}

const isMp4 = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= 12 &&
  bytes[4] === 0x66 && // f
  bytes[5] === 0x74 && // t
  bytes[6] === 0x79 && // y
  bytes[7] === 0x70; // p

export interface DreaminaProviderOptions {
  config: ProviderConfig;
  cli: DreaminaCli;
  /** Quanto tempo esperar uma chamada que mexe em arquivo grande (o download). */
  downloadTimeoutMs?: number;
}

export class DreaminaProvider implements VideoProvider {
  readonly id = PROVIDER;
  readonly config: ProviderConfig;
  readonly canLookup = true;
  readonly #cli: DreaminaCli;
  readonly #usdPerCredit: number;
  readonly #downloadTimeoutMs: number;

  constructor(options: DreaminaProviderOptions) {
    this.config = options.config;
    this.#cli = options.cli;
    const credits = options.config.credits;
    if (credits === undefined) {
      throw new Error('a Dreamina precisa do preço por crédito (credits) em video-providers.yaml');
    }
    this.#usdPerCredit = credits.usd_micros_per_credit;
    this.#downloadTimeoutMs = options.downloadTimeoutMs ?? 300_000;
  }

  estimate(seconds: number): Estimate {
    return estimateVideoCost(this.config, seconds);
  }

  /** Créditos → micro-dólares (inteiro, INV-010). */
  creditsToMicros(credits: number): number {
    return credits * this.#usdPerCredit;
  }

  // --- envio ------------------------------------------------------------------------------------------------------

  async submit(job: VideoJob): Promise<{ providerJobId: string }> {
    const ids = dreaminaIds(job.clientRef, job.images.length);
    const option = (key: string): string => String(this.config.options[key] ?? '');
    const title = safeTitle(job.title ?? job.clientRef);

    await this.#step(
      ['canvas', 'create', `Homefy ${title}`, '--project-id', ids.projectId],
      CanvasCreateData,
      'rejected',
    );
    for (const [i, url] of job.images.entries()) {
      if (!url.startsWith('https://')) {
        throw new VideoProviderError(
          PROVIDER,
          'rejected',
          'a foto de referência não é um endereço https',
        );
      }
      await this.#step(
        [
          'resource',
          'upload',
          '--project-id',
          ids.projectId,
          '--source-url',
          url,
          '--type',
          'image',
          '--name',
          `product-${i + 1}`,
          '--resource-id',
          ids.resourceIds[i] as string,
        ],
        ResourceUploadData,
        'rejected',
      );
    }

    const cited = new Set([...job.prompt.matchAll(REF_TOKEN)].map((m) => Number(m[1])));
    if ([...cited].some((n) => n < 1 || n > job.images.length)) {
      throw new VideoProviderError(
        PROVIDER,
        'rejected',
        'o pedido cita uma foto de referência que não foi enviada',
      );
    }
    let prompt: string;
    try {
      prompt = bindReferences(job.prompt, ids.resourceIds);
    } catch {
      throw new VideoProviderError(
        PROVIDER,
        'rejected',
        'o pedido cita uma foto de referência que não foi enviada',
      );
    }
    const refs = ids.resourceIds.flatMap((id) => ['--ref', `res:${id}`]);
    await this.#step(
      [
        'node',
        'create',
        'video',
        '--project-id',
        ids.projectId,
        '--node-id',
        ids.nodeId,
        '--update-id',
        ids.updateId,
        '--title',
        title,
        '--mode',
        refs.length > 0 ? 'm2v' : 't2v',
        '--model',
        option('model'),
        '--ratio',
        '9:16',
        '--resolution',
        option('resolution'),
        '--duration',
        String(job.seconds),
        ...refs,
        '--prompt',
        prompt,
      ],
      NodeCreateData,
      'rejected',
    );

    const quote = await this.#quote(ids.projectId, ids.nodeId);
    const quotedMicros = this.creditsToMicros(quote);
    const maxMicros = job.maxUsdMicros ?? this.estimate(job.seconds).usdMicros;
    if (quotedMicros > maxMicros) {
      throw new VideoProviderError(
        PROVIDER,
        'over_ceiling',
        'o orçamento da Dreamina passou do máximo aprovado',
        {
          details: { quotedCredits: quote, quotedUsdMicros: quotedMicros, maxUsdMicros: maxMicros },
        },
      );
    }
    // O teto confirmado é o MÁXIMO APROVADO em créditos (nunca menor que o orçamento, que já cabe nele).
    const ceiling = Math.max(quote, Math.floor(maxMicros / this.#usdPerCredit));
    const confirmed = await this.#step(
      [
        'node',
        'confirm',
        '--project-id',
        ids.projectId,
        '--node-id',
        ids.nodeId,
        '--credit-ceiling',
        String(ceiling),
      ],
      NodeConfirmData,
      'rejected',
    );

    // A partir daqui o envio PODE chegar à Dreamina: a marca fica antes, no volume privado, para a retomada saber (G-113).
    await this.#markRunAttempted(ids.submitId);
    const run = await this.#call(
      [
        'node',
        'run',
        '--project-id',
        ids.projectId,
        '--node-id',
        ids.nodeId,
        '--submit-id',
        ids.submitId,
        '--credit-token',
        confirmed.creditConfirmationToken,
      ],
      NodeRunData,
    );
    if (!run.ok) throw this.#runError(run.error, run.exitCode);
    const item = run.data.items[0];
    if (
      item?.error !== undefined ||
      (item !== undefined && operationState(item.state) === 'failed')
    ) {
      throw new VideoProviderError(PROVIDER, 'rejected', 'a Dreamina recusou a geração');
    }
    return {
      providerJobId: formatJobRef({
        projectId: ids.projectId,
        nodeId: ids.nodeId,
        submitId: ids.submitId,
        credits: quote,
      }),
    };
  }

  /** A retomada: adota o envio que a Dreamina conhece pelo mesmo `submitId`, ou diz que reenviar é seguro (`null`), ou não sabe (lança). */
  async lookup(
    job: Pick<VideoJob, 'clientRef' | 'images'>,
  ): Promise<{ providerJobId: string } | null> {
    const ids = dreaminaIds(job.clientRef, job.images.length);
    if (!(await this.#runAttempted(ids.submitId))) return null; // o `node run` nunca foi chamado: nada foi enviado
    const status = await this.#call(
      ['operation', 'status', ids.submitId, '--project-id', ids.projectId],
      OperationData,
    );
    if (!status.ok) {
      if (status.error.class === 'auth_required') {
        throw new VideoProviderError(
          PROVIDER,
          'unauthorized',
          'a sessão da Dreamina não vale mais',
        );
      }
      throw this.#unknown();
    }
    const submission = status.data.submission;
    if (submission !== undefined && submission.state.toLowerCase() === 'absent') {
      if (submission.resubmittable) return null; // a própria Dreamina diz que o envio não existe e pode ser refeito
      throw this.#unknown();
    }
    const credits = await this.#quote(ids.projectId, ids.nodeId).catch(() => null);
    return {
      providerJobId: formatJobRef({
        projectId: ids.projectId,
        nodeId: ids.nodeId,
        submitId: ids.submitId,
        credits,
      }),
    };
  }

  // --- consulta e download ----------------------------------------------------------------------------------------

  async poll(providerJobId: string): Promise<PollResult> {
    const ref = this.#ref(providerJobId);
    const op = await this.#operation(ref);
    if (op === 'running') return { state: 'running' };
    const state = operationState(op.state);
    if (state === 'running') return { state: 'running' };
    if (state === 'failed')
      return { state: 'failed', reason: 'a Dreamina informou falha na geração' };
    const resource = op.resources.find((r) => operationState(r.state) === 'succeeded');
    if (resource === undefined) {
      // "Terminou" sem nenhum recurso utilizável não é sucesso (completion-and-validation.md).
      return { state: 'failed', reason: 'a Dreamina terminou sem vídeo' };
    }
    return {
      state: 'succeeded',
      downloadUrl: `dreamina:resource:${resource.resourceId}`,
      seconds: null,
      meta: {
        provider: PROVIDER,
        model: String(this.config.options.model ?? ''),
        resolution: String(this.config.options.resolution ?? ''),
        projectId: ref.projectId,
        nodeId: ref.nodeId,
        submitId: ref.submitId,
        resourceId: resource.resourceId,
        quotedCredits: ref.credits,
        usdMicrosPerCredit: this.#usdPerCredit,
      },
      ...(ref.credits === null ? {} : { costUsdMicros: this.creditsToMicros(ref.credits) }),
    };
  }

  async fetch(providerJobId: string, limits: { maxBytes: number }): Promise<VideoAsset> {
    const ref = this.#ref(providerJobId);
    const op = await this.#operation(ref);
    const resource =
      op === 'running'
        ? undefined
        : op.resources.find((r) => operationState(r.state) === 'succeeded');
    if (resource === undefined) {
      throw new VideoProviderError(PROVIDER, 'rejected', 'a Dreamina não tem o vídeo deste pedido');
    }
    const dir = join(this.#cli.home, 'downloads', ref.submitId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const target = join(dir, 'video.mp4');
    try {
      const downloaded = await this.#call(
        [
          'resource',
          'download',
          resource.resourceId,
          '--project-id',
          ref.projectId,
          '--output',
          target,
        ],
        ResourceDownloadData,
        { timeoutMs: this.#downloadTimeoutMs },
      );
      if (!downloaded.ok)
        throw this.#error(downloaded.error, 'rejected', 'não consegui baixar o vídeo da Dreamina');
      if (downloaded.data.size > limits.maxBytes) {
        throw new VideoProviderError(PROVIDER, 'too_large', 'o vídeo passa do tamanho máximo');
      }
      // O caminho que a CLI devolve é dado de fora: o Alfred lê só o arquivo que ELE pediu.
      const info = await stat(target);
      if (info.size > limits.maxBytes) {
        throw new VideoProviderError(PROVIDER, 'too_large', 'o vídeo passa do tamanho máximo');
      }
      const bytes = new Uint8Array(await readFile(target));
      if (bytes.byteLength !== downloaded.data.size) {
        throw new VideoProviderError(PROVIDER, 'bad_response', 'o download veio com outro tamanho');
      }
      if (createHash('sha256').update(bytes).digest('hex') !== downloaded.data.sha256) {
        throw new VideoProviderError(
          PROVIDER,
          'bad_response',
          'o download não confere com o hash da Dreamina',
        );
      }
      if (!isMp4(bytes))
        throw new VideoProviderError(PROVIDER, 'not_a_video', 'o arquivo não é um vídeo MP4');
      return { bytes, contentType: 'video/mp4' };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // --- peças ------------------------------------------------------------------------------------------------------

  #ref(providerJobId: string): DreaminaJobRef {
    const ref = parseJobRef(providerJobId);
    if (ref === null)
      throw new VideoProviderError(PROVIDER, 'rejected', 'o id do pedido não é da Dreamina');
    return ref;
  }

  async #operation(ref: DreaminaJobRef): Promise<OperationDataT | 'running'> {
    const result = await this.#call(
      ['operation', 'wait', ref.submitId, '--project-id', ref.projectId, '--timeout', '0'],
      OperationData,
    );
    if (result.ok) return result.data;
    // `--timeout 0` consulta uma vez; "ainda não terminou" volta como operação incompleta (saída 20), que é só "esperando".
    if (result.exitCode === 20 || result.error.class === 'operation_incomplete') return 'running';
    throw this.#error(result.error, 'rejected', 'a Dreamina não reconhece este pedido');
  }

  async #quote(projectId: string, nodeId: string): Promise<number> {
    const quote = await this.#step(
      ['node', 'quote', '--project-id', projectId, '--node-id', nodeId],
      NodeQuoteData,
      'rejected',
    );
    const item = quote.items.find((i) => i.nodeId === nodeId);
    if (item === undefined || item.error !== undefined) {
      throw new VideoProviderError(
        PROVIDER,
        'rejected',
        'a Dreamina não conseguiu orçar este vídeo',
      );
    }
    return quote.totalMaxCredits;
  }

  /** Um passo ANTES do envio: nada foi cobrado, então o erro definitivo é `rejected` e o passageiro, `unavailable`. */
  async #step<S extends z.ZodType>(
    args: string[],
    schema: S,
    definitive: VideoProviderErrorReason,
  ): Promise<z.infer<S>> {
    const result = await this.#call(args, schema);
    if (!result.ok)
      throw this.#error(result.error, definitive, 'a Dreamina recusou um passo do pedido');
    return result.data;
  }

  async #call<S extends z.ZodType>(
    args: string[],
    schema: S,
    options: { timeoutMs?: number } = {},
  ): Promise<CliResult<z.infer<S>>> {
    try {
      return await this.#cli.run(args, schema, options);
    } catch (error) {
      if (error instanceof DreaminaCliFailure) {
        throw new VideoProviderError(
          PROVIDER,
          error.kind === 'timeout'
            ? 'timeout'
            : error.kind === 'spawn'
              ? 'unavailable'
              : 'bad_response',
          error.message,
        );
      }
      throw error;
    }
  }

  #error(
    error: CliError,
    definitive: VideoProviderErrorReason,
    message: string,
  ): VideoProviderError {
    if (error.class === 'auth_required' || error.requiredAction === 'login') {
      return new VideoProviderError(
        PROVIDER,
        'unauthorized',
        'a Dreamina não está conectada no executor',
      );
    }
    if (error.retryable === true) return new VideoProviderError(PROVIDER, 'unavailable', message);
    return new VideoProviderError(PROVIDER, definitive, message, {
      details: { code: error.code.slice(0, 80) },
    });
  }

  /**
   * O erro do `node run`, como a skill da CLI manda ler (`SKILL.md`, "Error decisions"): passageiro (`retryable`) ou incompleto (saída 20,
   * `operation_incomplete`) deixa o desfecho DESCONHECIDO — quem decide é a retomada, pelo mesmo `submitId`; o resto (entrada inválida, crédito
   * insuficiente, permissão, segurança) é a Dreamina dizendo não: `rejected`, e a retomada ainda confere pelo mesmo id antes de dar por recusado.
   */
  #runError(error: CliError, exitCode: number): VideoProviderError {
    if (error.class === 'auth_required' || error.requiredAction === 'login') {
      return new VideoProviderError(
        PROVIDER,
        'unauthorized',
        'a Dreamina não está conectada no executor',
      );
    }
    if (error.retryable === true || exitCode === 20 || error.class === 'operation_incomplete') {
      return new VideoProviderError(PROVIDER, 'unavailable', 'a Dreamina não confirmou o envio', {
        details: { code: error.code.slice(0, 80) },
      });
    }
    return new VideoProviderError(PROVIDER, 'rejected', 'a Dreamina recusou a geração', {
      details: { code: error.code.slice(0, 80) },
    });
  }

  #unknown(): VideoProviderError {
    return new VideoProviderError(
      PROVIDER,
      'submission_unknown',
      'não dá para saber se a Dreamina recebeu o envio',
      {
        retryable: false,
      },
    );
  }

  #marker(submitId: string): string {
    return join(this.#cli.home, 'homefy-runs', submitId);
  }

  async #markRunAttempted(submitId: string): Promise<void> {
    await mkdir(join(this.#cli.home, 'homefy-runs'), { recursive: true, mode: 0o700 });
    await writeFile(this.#marker(submitId), new Date().toISOString(), { mode: 0o600 });
  }

  async #runAttempted(submitId: string): Promise<boolean> {
    try {
      await stat(this.#marker(submitId));
      return true;
    } catch {
      return false;
    }
  }
}
