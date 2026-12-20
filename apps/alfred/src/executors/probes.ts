/**
 * O "testar conexão" do que só o EXECUTOR abre (M11, T-1118; ADR-053; ADR-045 ponto 8; INV-001). Cada teste monta o conector com a configuração
 * que o ambiente fundido com o cofre dá (a mesma de uma recarga) e faz a chamada MAIS BARATA que só LÊ:
 *  - loja: `shop { … }` com o token de escrita (os escopos; nenhuma mutação);
 *  - WhatsApp: o estado da conexão da instância (nenhuma mensagem);
 *  - R2: `HEAD` de uma chave que não existe (nenhum objeto gravado);
 *  - Meta: a lista de ferramentas do MCP conferida contra o lock (nenhuma escrita);
 *  - Kling e Veo: a consulta de um pedido que não existe (nada é criado nem cobrado);
 *  - Klaviyo: `GET /api/accounts/` (nenhum perfil, lista ou campanha);
 *  - Página da Meta (comentário → direct, ADR-073): `GET {Página}?fields=id` (nenhuma mensagem).
 * A frase é do Alfred: nunca o segredo, nunca o que a plataforma disse (INV-004, INV-008). Mora em `executors/` porque monta escritores
 * (a barreira de lint dos `writer*`).
 */
import { checkKlaviyoKey, fakeKlaviyoCheck } from '../connectors/klaviyo/account';
import { createExecutorEvolution } from '../connectors/evolution/writer-access';
import { isMetaError } from '../connectors/meta';
import { isMetaSocialError } from '../connectors/meta-social/errors';
import { createExecutorMetaSocial } from '../connectors/meta-social/writer-access';
import { createMetaWriterFor } from '../connectors/meta/writer-access';
import { isShopifyError } from '../connectors/shopify/errors';
import { createExecutorShopify } from '../connectors/shopify/writer-access';
import { MediaStoreError } from '../connectors/storage/errors';
import { PROBE_MEDIA_KEY } from '../connectors/storage/key';
import { createExecutorMedia } from '../connectors/storage/writer-access';
import { VideoProviderError } from '../connectors/video/errors';
import { createExecutorVideo } from '../connectors/video/writer-access';
import { ConfigError } from '../config';
import { loadVideoProviders } from '../creatives/video-providers';
import type { Probe, ProbeResult } from '../credentials/tester';
import { noopLogger } from '../lib/logger';
import { shopifyRefusalMessage } from '../credentials/probes';
import { offMessage } from '../system/integrations';
import { loadExecutorConfig, type ExecutorConfig } from './config';

const CONFIG_PROBLEM: ProbeResult = {
  ok: false,
  message: 'A configuração do executor não fecha com esta credencial.',
};

const withConfig =
  (run: (config: ExecutorConfig) => Promise<ProbeResult>): Probe =>
  async (env) => {
    let config: ExecutorConfig;
    try {
      config = loadExecutorConfig(env);
    } catch (error) {
      if (error instanceof ConfigError) return CONFIG_PROBLEM;
      throw error;
    }
    return run(config);
  };

const off = (config: ExecutorConfig, id: string): ProbeResult | null => {
  const message = offMessage(config.integrations.find((i) => i.integration === id));
  return message === null ? null : { ok: false, message };
};

const shopifyWrite = withConfig(async (config) => {
  const missing = off(config, 'shopify');
  if (missing !== null || config.shopifyWrite === null) return missing ?? CONFIG_PROBLEM;
  try {
    const shopify = createExecutorShopify(config.shopifyRead, config.shopifyWrite, {
      logger: noopLogger,
    });
    // Com Client ID + secret, isto primeiro troca os dois por um token (ADR-058); depois confere a loja e que o token só escreve produtos.
    const store = await shopify.writer.shop();
    return {
      ok: true,
      message: `Conectada: ${store.domain}, o app de escrita só tem write_products.`,
    };
  } catch (error) {
    if (isShopifyError(error)) return { ok: false, message: shopifyRefusalMessage(error, 'write') };
    throw error;
  }
});

const evolution = withConfig(async (config) => {
  const missing = off(config, 'whatsapp');
  if (missing !== null || config.evolution === null) return missing ?? CONFIG_PROBLEM;
  const { writer } = createExecutorEvolution(config.evolution, { logger: noopLogger });
  const state = await writer.connectionState();
  return state === 'open'
    ? { ok: true, message: 'A Evolution respondeu: a instância está conectada ao WhatsApp.' }
    : {
        ok: false,
        message:
          state === 'connecting'
            ? 'A Evolution respondeu, mas a instância ainda está conectando (leia o QR code).'
            : 'A Evolution respondeu, mas a instância está desconectada do WhatsApp.',
      };
});

const storage = withConfig(async (config) => {
  const missing = off(config, 'storage');
  if (missing !== null || config.media === null) return missing ?? CONFIG_PROBLEM;
  try {
    await createExecutorMedia(config.media, { logger: noopLogger }).head(PROBE_MEDIA_KEY);
    return {
      ok: true,
      message: 'O R2 respondeu: a chave de escrita lê o bucket (nada foi gravado).',
    };
  } catch (error) {
    if (error instanceof MediaStoreError) {
      return { ok: false, message: `O R2 recusou (${error.reason}).` };
    }
    throw error;
  }
});

const metaWrite = withConfig(async (config) => {
  const missing = off(config, 'meta');
  if (missing !== null) return missing;
  const handle = createMetaWriterFor(config.meta);
  if (handle === null) return { ok: false, message: 'A conta da Meta não está conectada.' };
  try {
    await handle.gate.ensure(); // lista as ferramentas (só leitura) e confere contra o lock (INV-007)
    return {
      ok: true,
      message: 'A Meta respondeu: o token de escrita vale e as ferramentas batem.',
    };
  } catch (error) {
    if (isMetaError(error)) return { ok: false, message: `A Meta recusou (${error.reason}).` };
    throw error;
  }
});

const video = (provider: 'kling' | 'veo'): Probe =>
  withConfig(async (config) => {
    const missing = off(config, 'video');
    if (missing !== null) return missing;
    if (config.video === null || config.video.provider !== provider) {
      return {
        ok: false,
        message: `O vídeo está ligado em outro provedor; a ${provider === 'kling' ? 'Kling' : 'Veo'} não é usada agora.`,
      };
    }
    const client = createExecutorVideo(config.video, { catalog: loadVideoProviders() });
    try {
      // Um pedido que não existe: o provedor confere a chave e diz "não achei". Nada é criado nem cobrado.
      await client.poll(provider === 'kling' ? 't2v:homefy-probe' : 'operations/homefy-probe');
      return { ok: true, message: 'O provedor de vídeo respondeu: a chave vale.' };
    } catch (error) {
      if (error instanceof VideoProviderError) {
        return error.reason === 'unauthorized'
          ? { ok: false, message: 'O provedor de vídeo recusou a chave.' }
          : error.reason === 'unavailable' || error.reason === 'timeout'
            ? { ok: false, message: 'O provedor de vídeo não respondeu agora.' }
            : {
                ok: true,
                message: 'O provedor de vídeo respondeu: a chave vale (nada foi criado).',
              };
      }
      throw error;
    }
  });

const klaviyo = withConfig(async (config) => {
  const missing = off(config, 'klaviyo');
  if (missing !== null) return missing;
  const key = config.klaviyoKey;
  if (key === null) return { ok: false, message: 'Sem chave do Klaviyo.' };
  return config.connectorsMode === 'real' ? checkKlaviyoKey({ key }) : fakeKlaviyoCheck(key);
});

const metaSocial = withConfig(async (config) => {
  const missing = off(config, 'meta_social');
  if (missing !== null) return missing;
  const meta = createExecutorMetaSocial(config.metaSocial);
  if (meta === null) return CONFIG_PROBLEM;
  try {
    await meta.writer.checkPage();
    return { ok: true, message: 'A Meta reconheceu a Página com este token (nada foi enviado).' };
  } catch (error) {
    if (isMetaSocialError(error)) {
      return {
        ok: false,
        message:
          error.reason === 'unauthorized'
            ? 'A Meta recusou o token da Página.'
            : error.retryable
              ? 'A Meta não respondeu agora.'
              : 'A Meta não reconheceu a Página com este token.',
      };
    }
    throw error;
  }
});

/** O que o executor sabe testar. Campo fora desta lista não tem botão "Testar" (`testReader` ausente no catálogo). */
export const EXECUTOR_PROBES: Readonly<Record<string, Probe>> = {
  'shopify.token_write': shopifyWrite,
  'shopify.write_client_id': shopifyWrite,
  'shopify.write_client_secret': shopifyWrite,
  'evolution.api_key': evolution,
  'evolution.url': evolution,
  'r2.access_key': storage,
  'r2.endpoint': storage,
  'meta.token_write': metaWrite,
  'kling.api_key': video('kling'),
  'veo.api_key': video('veo'),
  'klaviyo.api_key': klaviyo,
  'meta_social.page_token_write': metaSocial,
};
