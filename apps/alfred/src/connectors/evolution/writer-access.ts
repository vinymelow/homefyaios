/**
 * A Evolution do EXECUTOR (ADR-039; INV-001, INV-013): o escritor com a chave de escrita, escolhido pelo modo dos conectores.
 *
 *  - `fake` com `EVOLUTION_FAKE_URL`: a Evolution falsa de rede, a MESMA que o "celular do dono" usa para responder;
 *  - `fake` sem URL: a falsa em memória (testes de um processo só; o teste recebe o servidor para conversar com ele);
 *  - `real`: a Evolution do dono, com a chave de escrita que só o executor recebe.
 *
 * Mora ao lado do escritor e leva o nome dele de propósito: a regra de lint `writer*` só deixa o executor importá-lo.
 */
import type { Logger } from '../../lib/logger';
import {
  FAKE_EVOLUTION_API_KEY,
  FAKE_EVOLUTION_INSTANCE,
  FakeEvolutionServer,
  parseFakeEvolutionUrl,
} from './fake';
import { createEvolutionWriter, type EvolutionWriter } from './writer';

/**
 * O que o executor X3 usa para ENVIAR pelo WhatsApp (ADR-039). Só existe neste processo (INV-001). Em modo falso não há chave: o
 * escritor da Evolution falsa usa a dela, sem segredo nenhum.
 */
export type EvolutionWriteConfig =
  | {
      mode: 'fake';
      /** A Evolution falsa de rede; sem ela, a falsa roda dentro do próprio processo. */
      fakeUrl?: string;
    }
  | {
      mode: 'real';
      /** A origem da Evolution do dono (`https://…`, ou `http://` na rede interna do Compose). */
      url: string;
      instance: string;
      /** A chave da instância. Contém segredo: nunca registrar. */
      apiKeyWrite: string;
    };

export interface ExecutorEvolution {
  writer: EvolutionWriter;
  /** Só na falsa em memória: o servidor, para o teste conversar com ele. */
  fake?: FakeEvolutionServer;
}

export function createExecutorEvolution(
  config: EvolutionWriteConfig,
  _options: { logger: Logger },
): ExecutorEvolution {
  if (config.mode === 'real') {
    return {
      writer: createEvolutionWriter({
        baseUrl: config.url,
        instance: config.instance,
        apiKey: config.apiKeyWrite,
        mode: 'real',
      }),
    };
  }
  if (config.fakeUrl !== undefined) {
    return {
      writer: createEvolutionWriter({
        baseUrl: parseFakeEvolutionUrl(config.fakeUrl).origin,
        instance: FAKE_EVOLUTION_INSTANCE,
        apiKey: FAKE_EVOLUTION_API_KEY,
        mode: 'fake',
      }),
    };
  }
  const fake = new FakeEvolutionServer();
  return {
    writer: createEvolutionWriter({
      baseUrl: 'http://fake-evolution.internal',
      instance: fake.instance,
      apiKey: fake.apiKey,
      mode: 'fake',
      fetch: (url, init) => fake.fetch(url, init),
    }),
    fake,
  };
}
