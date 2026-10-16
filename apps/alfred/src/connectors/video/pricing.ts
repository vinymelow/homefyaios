/**
 * A estimativa de custo de um vídeo: função PURA sobre a configuração do provedor (`knowledge/ops/video-providers.yaml`), sem rede e sem
 * credencial. É por isso que o orquestrador (sem token) a usa para propor e o X5 a repete ao executar (ADR-041, ponto 5). Dinheiro é
 * micro-dólar inteiro (INV-010): preço por segundo × segundos inteiros, sem ponto flutuante.
 */
import type { ProviderConfig } from '../../creatives/video-providers';
import type { Estimate } from './types';

/** A duração é uma das que o provedor aceita? (Dentro de [min, max] e, se o provedor lista as aceitas, uma delas.) */
export const secondsFit = (config: ProviderConfig, seconds: number): boolean =>
  Number.isInteger(seconds) &&
  seconds >= config.min_seconds &&
  seconds <= config.max_seconds &&
  (config.allowed_seconds === undefined || config.allowed_seconds.includes(seconds));

export function estimateVideoCost(config: ProviderConfig, seconds: number): Estimate {
  if (!Number.isInteger(seconds) || seconds < 1) {
    throw new RangeError(`duração inválida para a estimativa: ${seconds}`);
  }
  const usdMicros = config.price_per_second_usd_micros * seconds;
  if (!Number.isSafeInteger(usdMicros))
    throw new RangeError('estimativa fora do alcance de um inteiro seguro');
  return { usdMicros, seconds };
}
