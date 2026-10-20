/**
 * O R2 FALSO (o armazenamento dos vídeos, ADR-041 ponto 14) visto pelo teste: o que o executor GUARDOU, com o `sha256` e quem gravou, e o
 * que o armazenamento recebeu. Fala direto com o R2 falso, sem passar pela Alfred.
 */
import { FAKE_R2_URL } from './env';

/** Um objeto guardado (sem os bytes: `bytes` é o tamanho). */
export interface StoredObject {
  key: string;
  bytes: number;
  contentType: string;
  etag: string;
  sha256: string;
  putAt: string;
  /** A chave de acesso que gravou (a de ESCRITA do executor, constante da falsa). */
  putBy: string;
}

export interface R2Request {
  at: string;
  method: string;
  path: string;
  /** A chave de ACESSO usada (nunca o segredo), se a assinatura conferiu. */
  accessKeyId: string | null;
  status: number;
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${FAKE_R2_URL}${path}`);
  if (!response.ok) throw new Error(`o R2 falso respondeu ${response.status} em ${path}`);
  return (await response.json()) as T;
}

export const storedObjects = (): Promise<StoredObject[]> => get('/__fake/objects');
export const r2Requests = (): Promise<R2Request[]> => get('/__fake/requests');

/** Os bytes de um objeto, para o teste conferir o conteúdo. */
export async function storedBytes(key: string): Promise<Uint8Array> {
  const response = await fetch(`${FAKE_R2_URL}/__fake/raw?key=${encodeURIComponent(key)}`);
  if (!response.ok) throw new Error(`o R2 falso respondeu ${response.status} para o objeto ${key}`);
  return new Uint8Array(await response.arrayBuffer());
}
