/**
 * O ESCRITOR da Meta do EXECUTOR (ADR-047 pontos 2 e 3; INV-001, INV-013): escolhido pelo modo dos conectores. Só o token de escrita
 * existe no processo.
 *
 *  - `fake` sem URL: a Meta falsa DE PROCESSO, sem rede;
 *  - `fake` com `META_MCP_FAKE_URL`: o MESMO cliente MCP apontado para o `fake-meta` de rede, com o token de escrita constante da falsa;
 *  - `real`: o servidor `https://mcp.facebook.com/ads` com o token de ESCRITA, e só com um `tools.lock.json` já conferido (`verified`).
 *
 * Mora ao lado dos escritores e leva o nome deles de propósito: a regra de lint `writer*` só deixa o executor importá-lo.
 */
import { LockGate } from './lock';
import { McpClient, type FetchApi } from './mcp';
import { FakeMeta, inProcessMetaFetch } from './fake/server';
import { MetaMcpWriter } from './writer';
import type { AdsWriter } from './types';
import { FAKE_META_WRITER_TOKEN, META_MCP_ORIGIN } from './version';

export type MetaWriteConfig =
  | { mode: 'fake'; accountIds: readonly string[]; fakeUrl?: string }
  | {
      mode: 'real';
      accountIds: readonly string[];
      /** Contém segredo: nunca registrar. */
      tokenWrite: string;
    }
  /** Sem conta conectada (P1) o X2 não escreve nada (INV-011). */
  | { mode: 'off' };

export interface MetaWriterHandle {
  writer: AdsWriter;
  /** O trinco do lock: o executor liga `onDrift` ao kill switch (nível 1). */
  gate: LockGate;
}

export interface MetaWriterOptions {
  timeoutMs?: number;
  fetch?: FetchApi;
  fake?: FakeMeta;
}

export function createMetaWriterFor(
  config: MetaWriteConfig,
  options: MetaWriterOptions = {},
): MetaWriterHandle | null {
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
      token: FAKE_META_WRITER_TOKEN,
      ...timeout,
      ...(fetchApi === undefined ? {} : { fetch: fetchApi }),
    });
    const gate = new LockGate({ client, access: 'write', mode: 'fake' });
    return { writer: new MetaMcpWriter({ client, gate, mode: 'fake' }), gate };
  }
  const client = new McpClient({
    baseUrl: META_MCP_ORIGIN,
    token: config.tokenWrite,
    ...timeout,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  const gate = new LockGate({ client, access: 'write', mode: 'real' });
  return { writer: new MetaMcpWriter({ client, gate, mode: 'real' }), gate };
}
