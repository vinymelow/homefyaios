/**
 * O que os protocolos da falsa (Kling, Veo e os arquivos) trocam com o serviço HTTP: um pedido já lido e uma resposta já decidida. Funções
 * puras sobre `FakeVideoServer`, sem soquete: o teste do adaptador fala com o serviço de verdade, e o teste do protocolo fala com
 * estas funções.
 */
export interface WireRequest {
  method: string;
  /** O caminho, sem a consulta. */
  path: string;
  query: URLSearchParams;
  /** Cabeçalhos em minúsculas. */
  headers: Readonly<Record<string, string | undefined>>;
  /** O JSON do corpo; `undefined` se não havia corpo ou se não era JSON (`bodyIsJson` diz qual). */
  body: unknown;
  bodyIsJson: boolean;
  /** A origem que o cliente usou para chegar (`http://fake-video:4040`): as URLs de download saem dela, então servem a quem perguntou. */
  origin: string;
}

export type WireResponse =
  | { kind: 'json'; status: number; body: unknown }
  | { kind: 'file'; status: number; bytes: Uint8Array; contentType: string }
  | { kind: 'redirect'; location: string }
  /** Derruba a conexão sem responder (o envio foi aceito e cobrado, mas a resposta se perdeu). */
  | { kind: 'drop' };

export interface WireOutcome {
  response: WireResponse;
  protocol: 'kling' | 'veo' | 'files';
  authorized: boolean;
  /** Registrar o corpo do pedido (só nos POSTs de API). */
  logBody: boolean;
}
