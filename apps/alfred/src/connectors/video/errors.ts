/**
 * Erros do conector de vídeo (M5; ADR-041). O `reason` é estável (vai para o log e decide o que o X5 faz); `retryable` diz se tentar de
 * novo adianta. As mensagens NUNCA repetem o corpo recebido do provedor (dado externo, INV-004) nem a chave (INV-008).
 *
 * Como o X5 lê cada motivo (G-113): `rejected` e `unauthorized` são definitivos (o provedor disse não, nada foi cobrado); `unavailable`,
 * `timeout` e `network` são transitórios, MAS quem os recebe no ENVIO não sabe se o pedido chegou (o desfecho é desconhecido);
 * `bad_response` num 2xx é o pior caso (o provedor aceitou e a resposta não é a que o contrato prevê): também desconhecido.
 */
import { ExternalServiceError, type ErrorOptions } from '@homefy/core';

export type VideoProviderErrorReason =
  | 'bad_destination' // a chamada tentou sair do endereço configurado (ou o vídeo veio de um endereço que não é permitido)
  | 'unauthorized' // 401/403 ou código de autenticação: a chave não vale
  | 'rejected' // 4xx: o pedido não serve (conteúdo recusado, sem saldo, parâmetro inválido) e repetir não muda
  | 'unavailable' // 408/429/5xx ou limite de ritmo: tente depois
  | 'timeout'
  | 'network'
  | 'bad_response' // 2xx num formato que o contrato não prevê
  | 'too_large' // o arquivo passa do limite de tamanho
  | 'not_a_video' // o tipo de conteúdo do download não é de vídeo
  | 'unsupported' // o provedor não faz o que foi pedido (ex.: imagem de produto)
  | 'over_ceiling' // o orçamento do provedor passou do máximo aprovado: nada foi gerado nem cobrado (ADR-050)
  | 'submission_unknown'; // a retomada não consegue saber se o pedido chegou: não reenviar (INV-011)

export class VideoProviderError extends ExternalServiceError {
  readonly reason: VideoProviderErrorReason;
  readonly status: number | null;
  readonly provider: string;

  constructor(
    provider: string,
    reason: VideoProviderErrorReason,
    message: string,
    options: ErrorOptions & { retryable?: boolean; status?: number } = {},
  ) {
    super(`video:${provider}`, message, {
      code: `video.${provider}.${reason}`,
      retryable:
        options.retryable ??
        (reason === 'unavailable' || reason === 'timeout' || reason === 'network'),
      ...(options.cause === undefined ? {} : { cause: options.cause }),
      details: {
        ...options.details,
        ...(options.status === undefined ? {} : { status: options.status }),
      },
    });
    this.reason = reason;
    this.status = options.status ?? null;
    this.provider = provider;
  }
}

export const isVideoProviderError = (e: unknown): e is VideoProviderError =>
  e instanceof VideoProviderError;

/** O que um status HTTP de erro quer dizer: a chave não vale, tente depois, ou o pedido não serve. */
export function reasonForStatus(status: number): 'unauthorized' | 'unavailable' | 'rejected' {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 408 || status === 425 || status === 429 || status >= 500) return 'unavailable';
  return 'rejected';
}
