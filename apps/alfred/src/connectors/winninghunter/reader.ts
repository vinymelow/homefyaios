/**
 * A porta de LEITURA do WinningHunter (ADR-044 §4; IMPLEMENTATION.md §10.8): o que o resto da Alfred enxerga. Há duas implementações
 * com a mesma interface, a real (`client.ts`) e a falsa (`fake/`), escolhidas por `CONNECTORS_MODE` (INV-013). SÓ busca e crédito
 * (D-05): `get_ad_transcript` e `brief_competitor` ficam de fora (têm custo e podem gravar do outro lado). Nada aqui escreve na fonte.
 *
 * TUDO o que o WinningHunter devolve é DADO NÃO CONFIÁVEL (INV-004): texto de anúncio, nome de produto, URL e plataforma entram como
 * dados, nunca como instrução. O cliente já os clipa e sanea (`normalize.ts`) antes de chegarem aqui; quem os usa (A1/A2) os passa a
 * um LLM sempre dentro de um envelope `untrusted`.
 */
import type { WinningHunterSearchKind } from './version';

export type { WinningHunterSearchKind } from './version';

export interface WinningHunterSearchQuery {
  /** Produto, anúncio do Facebook, anúncio do TikTok ou loja Shopify (D-06: o TikTok vem só do WinningHunter). */
  kind: WinningHunterSearchKind;
  /** O termo de busca (nome do produto, palavra-chave). É DADO: entra clipado, nunca vira instrução. */
  terms: string;
  /** Mercado (ISO 3166-1 alfa-2), ex.: `US`. */
  market: string;
  /** Teto de resultados do cliente (o conector corta em `WH_MAX_RESULTS`). */
  limit: number;
}

/** Um resultado de busca, já saneado. Tudo aqui é DADO NÃO CONFIÁVEL (INV-004). */
export interface WinningHunterResult {
  /** O id na fonte (saneado: só caracteres simples, clipado). */
  id: string;
  kind: WinningHunterSearchKind;
  /** O texto que a fonte dá (nome do produto, título do anúncio). Clipado em `WH_MAX_TEXT`. */
  title: string;
  /** A URL da página/anúncio na fonte. Só `http(s)` e sem credencial; qualquer outro esquema vira `null`. */
  url: string | null;
  /** A plataforma de origem (`facebook`, `tiktok`, `shopify`, …), saneada. */
  platform: string;
  /** Quando o anúncio/produto foi visto pela primeira vez (ISO, UTC), ou `null`. Sinal de longevidade, não prova de lucro. */
  firstSeen: string | null;
  /** Há quantos dias está no ar (inteiro ≥ 0), ou `null`. Sinal, não prova. */
  daysRunning: number | null;
}

/** O saldo de crédito de pesquisa (o `check_credits` do D-05): o laço de descoberta o lê antes de um lote grande (ADR-044 §6.5). */
export interface WinningHunterCredits {
  /** Crédito restante (inteiro ≥ 0). */
  remaining: number;
  /** Quando o saldo reseta (ISO, UTC), ou `null`. */
  resetsAt: string | null;
}

export interface ReaderCallOptions {
  signal?: AbortSignal;
}

export interface WinningHunterReader {
  readonly mode: 'fake' | 'real';
  /** Busca produtos ou anúncios na fonte. O retorno é dado não confiável, já saneado e clipado (INV-004). */
  search(
    query: WinningHunterSearchQuery,
    options?: ReaderCallOptions,
  ): Promise<WinningHunterResult[]>;
  /** O saldo de crédito de pesquisa (D-05). */
  checkCredits(options?: ReaderCallOptions): Promise<WinningHunterCredits>;
}
