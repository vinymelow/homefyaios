/**
 * A Shopify falsa de rede vista pelo teste (ADR-037, e2e/stack): o registro do que a loja recebeu (a prova do "nenhum arquivo de
 * tema alterado") e o produto como está, e uma edição "como o dono no admin da loja" (a prova da deriva). Fala direto com a loja
 * falsa, sem passar pela Alfred: é a verdade independente do que o sistema diz ter feito.
 */
import { FAKE_SHOPIFY_URL } from './env';

/** Uma requisição que a loja recebeu (o valor do token nunca é guardado, só qual app falou). */
export interface StoreRequest {
  name: string | null;
  kind: 'query' | 'mutation' | null;
  tokenKind: 'read' | 'write' | null;
  authorized: boolean;
  /** Os campos de raiz do documento: `products`, `productUpdate`... */
  fields: string[];
  variables: Record<string, unknown>;
}

export interface StoreProduct {
  numericId: number;
  title: string;
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  tags: string[];
  descriptionHtml: string;
  seoTitle: string | null;
  seoDescription: string | null;
  updatedAt: string;
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${FAKE_SHOPIFY_URL}${path}`);
  if (!response.ok) throw new Error(`a loja falsa respondeu ${response.status} em ${path}`);
  return (await response.json()) as T;
}

export const storeRequests = (): Promise<StoreRequest[]> => get('/__fake/requests');

/** Só as escritas: o que o sistema MUDOU na loja. */
export async function storeWrites(): Promise<StoreRequest[]> {
  return (await storeRequests()).filter((request) => request.kind === 'mutation');
}

export const storeProduct = (numericId: number): Promise<StoreProduct> =>
  get(`/__fake/products/${numericId}`);

/** O número do produto na loja a partir do GID (`gid://shopify/Product/8100000000007`). */
export const numericIdOf = (gid: string): number => Number(gid.split('/').at(-1));

/** O dono edita a página no admin da loja: sem passar pelo conector. A loja avisa o Alfred como avisa sempre. */
export async function editAsOwner(
  numericId: number,
  patch: Partial<
    Pick<StoreProduct, 'descriptionHtml' | 'title' | 'tags' | 'seoTitle' | 'seoDescription'>
  >,
): Promise<StoreProduct> {
  const response = await fetch(`${FAKE_SHOPIFY_URL}/__fake/products/${numericId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(`a edição no admin falhou: ${response.status}`);
  return (await response.json()) as StoreProduct;
}
