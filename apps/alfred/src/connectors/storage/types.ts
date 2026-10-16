/**
 * A porta da mídia (M5; ADR-041, ponto 6; IMPLEMENTATION.md §10.6): `put`, `head` e `get` (com `Range`). Dois papéis, duas
 * credenciais (G-106): o EXECUTOR escreve (`MediaWriter`, credencial de escrita) e a API só lê (`MediaReader`, outro token, só de
 * leitura) para o proxy do vídeo. Não existe `delete`: o arquivo nunca é apagado (INV-006).
 *
 * Todo byte vindo do armazenamento é conteúdo NÃO confiável (INV-004): só é servido como vídeo, nunca interpretado; o `contentType` que
 * ele devolve é informativo, quem o fixa ao servir é o Alfred.
 */
export interface MediaHead {
  bytes: number;
  contentType: string | null;
  etag: string | null;
}

export interface MediaRange {
  /** Primeiro byte (inclusive). */
  start: number;
  /** Último byte (inclusive); sem ele, até o fim. */
  end?: number;
}

export interface MediaObject {
  bytes: Uint8Array;
  contentType: string | null;
  /** O tamanho do objeto inteiro (não o do trecho). */
  totalBytes: number;
  /** O trecho devolvido, ou `null` se veio o objeto inteiro. */
  range: { start: number; end: number } | null;
}

export interface MediaReader {
  /** `null` se o objeto não existe. */
  head(key: string): Promise<MediaHead | null>;
  /** `null` se o objeto não existe. */
  get(key: string, range?: MediaRange): Promise<MediaObject | null>;
}

export interface MediaWriter extends MediaReader {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<MediaHead>;
}
