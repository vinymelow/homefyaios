/**
 * A leitura dos posts publicados no AGENDADOR (ADR-074): o leitor com o token SÓ de leitura da Página, escolhido pelo modo dos conectores.
 *
 *  - `fake`: a Meta falsa em memória, com três posts de exemplo; nada sai para a rede;
 *  - `real`: a Graph API com o token de leitura e os ids da Página e da conta do Instagram.
 *
 * O token de envio da Página nunca chega aqui: só o executor o tem (INV-001).
 */
import {
  FAKE_META_IG_USER_ID,
  FAKE_META_PAGE_ID,
  FAKE_META_PAGE_TOKEN_READ,
  FakeMetaSocialServer,
} from './fake';
import { createMetaPostsReader, type MetaPostsReader } from './reader';

export type MetaPostsReadConfig =
  | { mode: 'off' }
  | { mode: 'fake' }
  | {
      mode: 'real';
      /** O token de leitura da Página. Contém segredo: nunca registrar. */
      pageToken: string;
      pageId: string;
      igUserId: string;
    };

export interface SchedulerMetaPosts {
  reader: MetaPostsReader;
  /** Só na falsa: o servidor, para o teste trocar os posts. */
  fake?: FakeMetaSocialServer;
}

export function createSchedulerMetaPosts(config: MetaPostsReadConfig): SchedulerMetaPosts | null {
  if (config.mode === 'off') return null;
  if (config.mode === 'real') {
    return {
      reader: createMetaPostsReader({
        mode: 'real',
        pageToken: config.pageToken,
        pageId: config.pageId,
        igUserId: config.igUserId,
      }),
    };
  }
  const fake = new FakeMetaSocialServer();
  return {
    reader: createMetaPostsReader({
      mode: 'fake',
      pageToken: FAKE_META_PAGE_TOKEN_READ,
      pageId: FAKE_META_PAGE_ID,
      igUserId: FAKE_META_IG_USER_ID,
      origin: 'http://fake-meta-social.internal',
      fetch: fake.fetch,
    }),
    fake,
  };
}
