/**
 * O buscador do modo falso (INV-013): serve as páginas sintéticas de `fixtures.ts` no lugar da internet. Aplica as MESMAS travas de
 * URL do buscador de verdade (`assertPublicUrl`), então "endereço de rede interna" é recusado igual nos dois modos; só a conexão
 * é trocada por uma tabela. Página que não existe na tabela responde 404, como na rede.
 */
import { createHash } from 'node:crypto';
import { assertPublicUrl, FetchError, type FetchedPage, type PageFetcher } from './fetch';
import { FIXTURE_PAGES } from './fixtures';

/** A chave da tabela: sem âncora, sem barra final, com o endereço em minúsculas. */
export const fixtureKey = (url: URL): string => {
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host.toLowerCase()}${path}`;
};

export class FixturePageFetcher implements PageFetcher {
  readonly #pages: ReadonlyMap<string, string>;
  readonly #clock: () => Date;

  constructor(
    pages: Readonly<Record<string, string>> = FIXTURE_PAGES,
    clock: () => Date = () => new Date(),
  ) {
    this.#pages = new Map(
      Object.entries(pages).map(([url, html]) => [fixtureKey(new URL(url)), html]),
    );
    this.#clock = clock;
  }

  async fetch(rawUrl: string): Promise<FetchedPage> {
    const url = assertPublicUrl(rawUrl);
    const html = this.#pages.get(fixtureKey(url));
    if (html === undefined) throw new FetchError('status', 'a página respondeu 404');
    return {
      url: url.href,
      status: 200,
      contentType: 'text/html; charset=utf-8',
      html,
      bytes: Buffer.byteLength(html),
      fetchedAt: this.#clock(),
      contentHash: createHash('sha256').update(html).digest('hex'),
    };
  }
}
