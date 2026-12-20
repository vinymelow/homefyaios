/**
 * A Meta do comentário → direct no EXECUTOR (ADR-073 ponto 7; INV-001): o escritor com o token da Página, escolhido pelo modo dos conectores.
 *
 *  - `fake`: a Meta falsa em memória (testes e e2e); nada sai para a rede;
 *  - `real`: a Graph API, com o token da Página que só o executor recebe e os ids da Página e da conta do Instagram.
 *
 * Mora ao lado do escritor e leva o nome dele de propósito: a regra de lint `writer*` só deixa o executor importá-lo.
 */
import {
  FAKE_META_IG_USER_ID,
  FAKE_META_PAGE_ID,
  FAKE_META_PAGE_TOKEN,
  FakeMetaSocialServer,
} from './fake';
import { createMetaSocialWriter, type MetaSocialWriter } from './writer';

export type MetaSocialWriteConfig =
  | { mode: 'off' }
  | { mode: 'fake' }
  | {
      mode: 'real';
      /** O token da Página. Contém segredo: nunca registrar. */
      pageToken: string;
      pageId: string;
      igUserId: string;
    };

export interface ExecutorMetaSocial {
  writer: MetaSocialWriter;
  /** Só na falsa: o servidor, para o teste conferir o que saiu. */
  fake?: FakeMetaSocialServer;
}

export function createExecutorMetaSocial(config: MetaSocialWriteConfig): ExecutorMetaSocial | null {
  if (config.mode === 'off') return null;
  if (config.mode === 'real') {
    return {
      writer: createMetaSocialWriter({
        mode: 'real',
        pageToken: config.pageToken,
        pageId: config.pageId,
        igUserId: config.igUserId,
      }),
    };
  }
  const fake = new FakeMetaSocialServer();
  return {
    writer: createMetaSocialWriter({
      mode: 'fake',
      pageToken: FAKE_META_PAGE_TOKEN,
      pageId: FAKE_META_PAGE_ID,
      igUserId: FAKE_META_IG_USER_ID,
      origin: 'http://fake-meta-social.internal',
      fetch: fake.fetch,
    }),
    fake,
  };
}
