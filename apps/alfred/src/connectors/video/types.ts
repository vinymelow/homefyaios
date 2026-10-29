/**
 * A porta do provedor de vídeo (M5; IMPLEMENTATION.md §10.6; ADR-041, ponto 5): `estimate`, `submit`, `poll` e `fetch`, mais o `lookup`
 * que só alguns provedores sabem fazer. Quem a usa é o X5 (executor); o orquestrador usa só a estimativa pura (`pricing.ts`), sem credencial.
 *
 * Tudo o que o provedor devolve (ids, URLs, textos de status, o corpo da resposta) é conteúdo NÃO confiável (INV-004): o Alfred lê só o
 * que o contrato prevê, nunca o repete ao dono e nunca o trata como instrução.
 */
import type { VideoProviderId } from '@homefy/contracts';
import type { ProviderConfig } from '../../creatives/video-providers';

/** O pedido de UM vídeo. `clientRef` é a referência que o Alfred gravou ANTES de chamar (G-113). */
export interface VideoJob {
  clientRef: string;
  prompt: string;
  negativePrompt: string | null;
  /** A duração pedida, em segundos inteiros (dentro dos limites do provedor). */
  seconds: number;
  aspect: '9:16';
  /** As fotos reais do produto (https), para quem faz imagem para vídeo (`PRODUCT_DEMO`). Vazio: só texto. */
  images: readonly string[];
  /**
   * O MÁXIMO aprovado para este vídeo, em micro-dólares: a estimativa que a política conferiu contra os tetos do dono no pedido e de novo
   * agora (INV-002). Quem orça antes de gastar (a Dreamina, ADR-050) recusa, sem gastar, um orçamento acima dele e confirma só até ele.
   */
  maxUsdMicros?: number;
  /** Um nome legível para o painel do provedor (o nome do criativo); só letras, dígitos, espaço, ponto, hífen e sublinhado. */
  title?: string;
}

export type PollResult =
  | { state: 'queued' | 'running' }
  | {
      state: 'succeeded';
      /** Onde baixar (NÃO CONFIÁVEL: só vale se o endereço for permitido, `download.ts`). */
      downloadUrl: string;
      /** A duração que o provedor diz ter gerado; `null` se não disse. */
      seconds: number | null;
      /** O resto do que o provedor devolveu, reduzido a chaves simples (vai a `creatives.provider_meta`, nunca ao dono). */
      meta: Record<string, unknown>;
      /** O custo que o provedor orçou para ESTE job (a Dreamina: créditos × preço do crédito); sem ele vale a estimativa por segundo. */
      costUsdMicros?: number;
    }
  | { state: 'failed'; reason: string };

export interface VideoAsset {
  bytes: Uint8Array;
  contentType: string;
}

export interface Estimate {
  usdMicros: number;
  seconds: number;
}

export interface VideoProvider {
  readonly id: VideoProviderId;
  readonly config: ProviderConfig;
  /** O provedor procura um job pela referência do cliente (evita pagar duas vezes depois de uma queda no envio). */
  readonly canLookup: boolean;
  /** Função pura sobre a configuração: nenhuma chamada de rede. */
  estimate(seconds: number): Estimate;
  /**
   * Envia o pedido. O provedor COBRA ao aceitar: esta chamada não é repetida pelo Alfred (a fila não a refaz sozinha). Um erro
   * `rejected` quer dizer que nada foi aceito; qualquer outro erro deixa o desfecho DESCONHECIDO (G-113).
   */
  submit(job: VideoJob): Promise<{ providerJobId: string }>;
  /** Só se `canLookup`: o job que tem esta referência, ou `null`. */
  lookup(job: Pick<VideoJob, 'clientRef' | 'images'>): Promise<{ providerJobId: string } | null>;
  poll(providerJobId: string): Promise<PollResult>;
  /** Baixa o vídeo de um job que já terminou. Recusa endereço fora da lista, tipo que não é vídeo e arquivo acima de `maxBytes`. */
  fetch(providerJobId: string, limits: { maxBytes: number }): Promise<VideoAsset>;
}
