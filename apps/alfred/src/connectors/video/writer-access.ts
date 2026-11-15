/**
 * O provedor de vídeo do EXECUTOR (ADR-041, pontos 5 e 12; INV-001, INV-013): o provedor que gera (`VIDEO_PROVIDER`), escolhido pelo
 * modo dos conectores. Só a chave do provedor escolhido existe no processo.
 *
 *  - `fake` + `fake`: o provedor falso DE PROCESSO (`FakeVideoProvider`), sem rede e sem chave;
 *  - `fake` + `kling` ou `veo`: o MESMO adaptador de produção apontado para o `fake-video` de rede (`VIDEO_FAKE_URL`), com as chaves
 *    constantes da falsa e a trava de endereço privado desligada só para o host da falsa (INV-013);
 *  - `real` + `kling` / `veo`: o adaptador de verdade, com a chave de ESCRITA (o provedor cobra ao aceitar o pedido).
 *
 * Mora ao lado dos escritores e leva o nome deles de propósito: a regra de lint `writer*` só deixa o executor importá-lo.
 */
import { InvariantError } from '@homefy/core';
import { UnavailableFrameInspector, type FrameInspector } from '../../creatives/frame-inspector';
import type { VideoProviderCatalog } from '../../creatives/video-providers';
import { FAKE_KLING_ACCESS_KEY, FAKE_KLING_SECRET_KEY, FAKE_VEO_API_KEY } from './fake/keys';
import { FakeFrameInspector } from './fake/inspector';
import { FakeVideoProvider } from './fake/provider';
import type { FakeVideoServer } from './fake/server';
import { KlingProvider } from './kling/writer';
import type { VideoProvider } from './types';
import { VeoProvider } from './veo/writer';
import { DreaminaProvider } from './dreamina/writer';
import { DreaminaCli, type DreaminaCliConfig, type CliTransport } from './dreamina/writer-cli';
import { DreaminaSession } from './dreamina/writer-session';
import type { Logger } from '../../lib/logger';

export type VideoWriteConfig =
  | {
      mode: 'fake';
      provider: 'fake';
    }
  | {
      mode: 'fake';
      provider: 'kling' | 'veo';
      /** O `fake-video` de rede (`http://host:porta`). */
      fakeUrl: string;
    }
  | {
      mode: 'real';
      provider: 'kling';
      /** Contém segredo: nunca registrar. */
      accessKeyWrite: string;
      /** Só a conta antiga da Kling tem chave secreta (assina o JWT); com a chave única da plataforma nova, fica de fora (G-216). */
      secretKeyWrite?: string;
    }
  | {
      mode: 'real';
      provider: 'veo';
      /** Contém segredo: nunca registrar. */
      apiKeyWrite: string;
    };

export function createExecutorVideo(
  config: VideoWriteConfig,
  options: { catalog: VideoProviderCatalog; fakeServer?: FakeVideoServer },
): VideoProvider {
  const { catalog } = options;
  if (config.mode === 'fake') {
    if (config.provider === 'fake') {
      return new FakeVideoProvider({
        config: catalog.get('fake'),
        ...(options.fakeServer === undefined ? {} : { server: options.fakeServer }),
      });
    }
    const url = new URL(config.fakeUrl);
    const moved = catalog.withBaseUrl(config.provider, url.origin).get(config.provider);
    if (config.provider === 'kling') {
      return new KlingProvider({
        config: moved,
        accessKey: FAKE_KLING_ACCESS_KEY,
        secretKey: FAKE_KLING_SECRET_KEY,
        extraDownloadHosts: [url.hostname],
        allowPrivate: true,
      });
    }
    return new VeoProvider({
      config: moved,
      apiKey: FAKE_VEO_API_KEY,
      extraDownloadHosts: [url.hostname],
      allowPrivate: true,
    });
  }
  if (config.provider === 'kling') {
    return new KlingProvider({
      config: catalog.get('kling'),
      accessKey: config.accessKeyWrite,
      ...(config.secretKeyWrite === undefined ? {} : { secretKey: config.secretKeyWrite }),
    });
  }
  if (config.provider === 'veo') {
    return new VeoProvider({ config: catalog.get('veo'), apiKey: config.apiKeyWrite });
  }
  throw new InvariantError('provedor de vídeo desconhecido');
}

/**
 * A Dreamina do executor (M11; ADR-050): a CLI fixada (ou a falsa, só com conectores falsos), o provedor de vídeo e a sessão (login pela
 * tela Conexões). Os três falam pela MESMA CLI, com o `HOME` privado do executor: a sessão nunca sai deste processo (INV-001, INV-008).
 */
export function createExecutorDreamina(
  config: DreaminaCliConfig & { fakeEnv?: Readonly<Record<string, string>> },
  options: { catalog: VideoProviderCatalog; logger?: Logger; transport?: CliTransport },
): { cli: DreaminaCli; provider: DreaminaProvider; session: DreaminaSession } {
  const cli = new DreaminaCli(config, {
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.transport === undefined ? {} : { transport: options.transport }),
  });
  return {
    cli,
    provider: new DreaminaProvider({ config: options.catalog.get('dreamina'), cli }),
    session: new DreaminaSession(cli),
  };
}

/**
 * Quem olha o que o vídeo mostra (ADR-041 ponto 7). No modo falso o inspetor lê o manifesto que o provedor falso embute (INV-013, e
 * toda tela o declara simulação); fora dele ninguém olha os quadros (o extrator e o modelo de visão são portões do dono), então tudo é
 * `unknown` e o vídeo vai ao dono.
 */
export function createExecutorInspector(
  config: VideoWriteConfig | null,
  options: { fakeDreamina?: boolean } = {},
): FrameInspector {
  return config?.mode === 'fake' || options.fakeDreamina === true
    ? new FakeFrameInspector()
    : new UnavailableFrameInspector();
}
