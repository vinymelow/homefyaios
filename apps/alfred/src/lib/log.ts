/**
 * Logger de produção da Alfred: pino, JSON em linha, com redação de segredos em TODA linha (INV-008).
 * Os módulos recebem a interface `Logger` (lib/logger.ts); só os pontos de entrada conhecem o pino.
 */
import pino from 'pino';
import { createScrubber, redactingSink, type LineSink } from './redact';

export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface CreateLoggerOptions {
  level?: LogLevel;
  /** Para onde escrever. Padrão: a saída padrão do processo. */
  destination?: LineSink;
  /** Valores secretos da configuração, removidos de qualquer texto (a senha do banco, o segredo de sessão). */
  secrets?: readonly string[];
  /** Nome do processo, gravado em cada linha (`api`, `scheduler`…). */
  service?: string;
}

/** Os dados de uma requisição que podem ir para o log: nunca cabeçalhos, nunca corpo. */
interface LoggedRequest {
  method?: string;
  url?: string;
  hostname?: string;
  host?: string;
  ip?: string;
  remoteAddress?: string;
}

export function createLogger(options: CreateLoggerOptions = {}): pino.Logger {
  const scrubber = createScrubber(options.secrets);
  const sink = redactingSink(options.destination ?? process.stdout, scrubber);
  return pino(
    {
      level: options.level ?? 'info',
      base: { service: options.service ?? 'alfred' },
      timestamp: pino.stdTimeFunctions.isoTime,
      serializers: {
        err: pino.stdSerializers.err,
        req: (req: LoggedRequest) => ({
          method: req.method,
          url: req.url,
          host: req.host ?? req.hostname,
          remoteAddress: req.ip ?? req.remoteAddress,
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
    },
    sink,
  );
}
