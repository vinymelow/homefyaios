/**
 * Escolhe o LEITOR da Meta pelo modo dos conectores (INV-013): `fake` em processo (a Meta falsa, nenhuma rede); `fake` com
 * `META_MCP_FAKE_URL` é o MESMO cliente MCP apontado para o serviço `fake-meta` (a pilha de ponta a ponta); `real` é a conta de verdade,
 * com o token de LEITURA. O resto da Alfred só conhece `AdsReader`.
 *
 * O token de leitura vive no scheduler (ingestão). O de escrita não passa por aqui: mora em `writer-access.ts` e só o executor o importa.
 */
import { LockGate } from './lock';
import { McpClient, type FetchApi } from './mcp';
import { FakeMeta, inProcessMetaFetch } from './fake/server';
import { MetaMcpReader } from './reader';
import type { AdsReader } from './types';
import { FAKE_META_READER_TOKEN, META_MCP_ORIGIN } from './version';

export type { AdsReader, InsightRow, InsightsQuery } from './types';
export { MetaError, isMetaError } from './errors';

export type MetaReadConfig =
  | {
      mode: 'fake';
      /** As contas que o Alfred pode ler (vazio = a conta de fábrica da Meta falsa). */
      accountIds: readonly string[];
      /** A Meta falsa DE REDE (ADR-037): `http://host:porta` do serviço `fake-meta`. Só em modo `fake` (INV-013). */
      fakeUrl?: string;
    }
  | {
      mode: 'real';
      accountIds: readonly string[];
      /** Contém segredo: nunca registrar. */
      tokenRead: string;
    }
  /** Conta ainda não conectada (P1, portão do dono): a ingestão não roda (INV-011). Não derruba o boot. */
  | { mode: 'off' };

export interface MetaReaderOptions {
  timeoutMs?: number;
  /** Os testes trocam o `fetch`; sem ele, o conector usa o `fetch` global. */
  fetch?: FetchApi;
  /** A Meta falsa em processo (só `mode: 'fake'` sem `fakeUrl`); sem ela, uma nova. */
  fake?: FakeMeta;
}

export function createMetaReaderFor(
  config: MetaReadConfig,
  options: MetaReaderOptions = {},
): AdsReader | null {
  if (config.mode === 'off') return null;
  const timeout = options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs };
  if (config.mode === 'fake') {
    const fetchApi =
      options.fetch ??
      (config.fakeUrl === undefined
        ? (inProcessMetaFetch(options.fake ?? new FakeMeta()) as FetchApi)
        : undefined);
    const client = new McpClient({
      baseUrl: config.fakeUrl ?? 'http://fake-meta.internal',
      token: FAKE_META_READER_TOKEN,
      ...timeout,
      ...(fetchApi === undefined ? {} : { fetch: fetchApi }),
    });
    return new MetaMcpReader({
      client,
      gate: new LockGate({ client, access: 'read', mode: 'fake' }),
      mode: 'fake',
    });
  }
  const client = new McpClient({
    baseUrl: META_MCP_ORIGIN,
    token: config.tokenRead,
    ...timeout,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  return new MetaMcpReader({
    client,
    gate: new LockGate({ client, access: 'read', mode: 'real' }),
    mode: 'real',
  });
}
