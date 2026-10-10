/**
 * Sinal de vida externo (IMPLEMENTATION.md §17.4). O `alfred-scheduler` avisa o healthchecks.io a cada 5 minutos
 * ("estou vivo e enxergo o banco"); se os avisos param (VPS fora, processo travado, banco inalcançável), o serviço
 * avisa o dono por e-mail e Telegram, FORA do VPS. É a única proteção que existe quando o servidor inteiro cai.
 *
 * Regras:
 *  - O aviso de "vivo" só sai se a checagem passar. Uma checagem que falha manda `/fail` com o motivo (alerta na hora,
 *    sem esperar o prazo); um processo travado simplesmente deixa de avisar.
 *  - A URL do check é um segredo de fato (quem a tem consegue forjar o "vivo"): nunca vai ao log, só o host.
 *  - Nada aqui derruba o processo: falha de rede vira aviso no log e uma nova tentativa no próximo intervalo.
 */
import type { Logger } from '../lib/logger';

export interface HeartbeatOptions {
  /** `https://hc-ping.com/<uuid>`. */
  url: string;
  intervalMs: number;
  /** Devolve `null` se está tudo bem, ou o motivo (texto curto, sem segredos) se não está. */
  check: () => Promise<string | null>;
  logger: Logger;
  /** Tempo máximo da checagem e de cada chamada HTTP. Padrão: 10 s. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export type BeatResult = 'ok' | 'fail' | 'unreachable';

export class Heartbeat {
  readonly #options: Required<Omit<HeartbeatOptions, 'logger'>> & { logger: Logger };
  readonly #host: string;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<BeatResult> | null = null;

  constructor(options: HeartbeatOptions) {
    this.#options = {
      timeoutMs: 10_000,
      fetch: globalThis.fetch,
      ...options,
    };
    this.#host = new URL(options.url).host;
  }

  /** Avisa já (um endereço errado aparece no log na partida, não 5 minutos depois) e depois a cada intervalo. */
  start(): void {
    if (this.#timer) return;
    void this.beat();
    this.#timer = setInterval(() => void this.beat(), this.#options.intervalMs);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight?.catch(() => undefined);
  }

  /** Uma batida: checa e avisa. Nunca lança. Chamadas simultâneas se fundem numa só. */
  beat(): Promise<BeatResult> {
    this.#inFlight ??= this.#beat().finally(() => {
      this.#inFlight = null;
    });
    return this.#inFlight;
  }

  async #beat(): Promise<BeatResult> {
    const { url, check, logger, timeoutMs } = this.#options;
    let problem: string | null;
    try {
      problem = await withTimeout(check(), timeoutMs, 'a checagem de saúde demorou demais');
    } catch (error) {
      problem = error instanceof Error ? error.message : 'a checagem de saúde falhou';
    }

    try {
      if (problem === null) {
        await this.#call(url, 'GET');
        logger.debug({ host: this.#host }, 'sinal de vida enviado');
        return 'ok';
      }
      logger.warn(
        { host: this.#host, motivo: problem },
        'saúde ruim: avisando a falha ao healthchecks',
      );
      await this.#call(`${url.replace(/\/+$/, '')}/fail`, 'POST', problem);
      return 'fail';
    } catch (error) {
      logger.warn(
        { host: this.#host, erro: error instanceof Error ? error.message : String(error) },
        'não consegui avisar o healthchecks; tento de novo no próximo intervalo',
      );
      return 'unreachable';
    }
  }

  async #call(url: string, method: 'GET' | 'POST', body?: string): Promise<void> {
    const response = await this.#options.fetch(url, {
      method,
      signal: AbortSignal.timeout(this.#options.timeoutMs),
      ...(body === undefined
        ? {}
        : { body: body.slice(0, 1000), headers: { 'content-type': 'text/plain' } }),
    });
    if (!response.ok) throw new Error(`o healthchecks respondeu ${response.status}`);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
