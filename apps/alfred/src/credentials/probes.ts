/**
 * As chamadas de LEITURA do "testar conexão" que o agendador faz (T-707; ADR-045 ponto 8). Cada uma monta o conector com a configuração
 * que o ambiente fundido com o cofre dá (a mesma de um boot novo) e faz a chamada mais barata que prova que o token vale. Nenhuma
 * escreve na conta (INV-001) e nenhuma repete o que a plataforma disse (INV-004): a mensagem é fixa ou só leva contagem.
 */
import { isMetaError } from '../connectors/meta';
import { createMetaReaderFor } from '../connectors/meta';
import { isMetaSocialError } from '../connectors/meta-social/errors';
import { createSchedulerMetaPosts } from '../connectors/meta-social/reader-access';
import { createShopifyReaderFor } from '../connectors/shopify';
import { isShopifyError, type ShopifyError } from '../connectors/shopify/errors';
import { ConfigError, loadSchedulerConfig } from '../config';
import { noopLogger } from '../lib/logger';
import { offMessage } from '../system/integrations';
import type { Probe } from './tester';

const CONFIG_PROBLEM = 'A configuração do agendador não fecha com esta credencial.';

/** Os escopos que o erro guardou, só os que têm cara de escopo (dado da Shopify: nunca texto livre, INV-004). */
function scopesOf(error: ShopifyError): string {
  const raw = (error.details as { scopes?: unknown } | undefined)?.scopes;
  const scopes = Array.isArray(raw)
    ? raw.filter((s): s is string => typeof s === 'string' && /^[a-z_]{3,60}$/.test(s)).slice(0, 3)
    : [];
  return scopes.length > 0 ? scopes.join(', ') : 'write_…';
}

/**
 * A frase do "testar conexão" da Shopify para cada recusa (ADR-058): curta, em português, com o próximo passo. Nunca o que a Shopify
 * escreveu (INV-004) nem um segredo (INV-008). `app` diz de qual dos dois apps é o teste (Q-06).
 */
export function shopifyRefusalMessage(error: ShopifyError, app: 'read' | 'write'): string {
  switch (error.code) {
    case 'shopify.oauth_invalid_client':
      return 'A Shopify recusou o Client ID ou o secret. Copie de novo do Dev Dashboard.';
    case 'shopify.oauth_shop_not_permitted':
      return 'Este app não pode gerar token para esta loja: o app e a loja precisam estar na mesma organização.';
    case 'shopify.oauth_shop_not_found':
    case 'shopify.not_found':
      return 'A Shopify não achou a loja. Confira o endereço .myshopify.com.';
    case 'shopify.oauth_network':
    case 'shopify.oauth_unavailable':
    case 'shopify.network':
    case 'shopify.server_error':
      return 'A Shopify não respondeu. Tente de novo em alguns minutos.';
    case 'shopify.oauth_bad_response':
    case 'shopify.oauth_refused':
      return 'A Shopify respondeu à troca do token de um jeito inesperado. Tente de novo; se repetir, avise.';
    case 'shopify.unauthorized':
      return app === 'read'
        ? 'A Shopify recusou o token de leitura. Confira o app de leitura e cole de novo.'
        : 'A Shopify recusou o token de escrita. Confira o app de escrita e cole de novo.';
    case 'shopify.token_can_write':
      return `O app de leitura tem escopo de escrita (${scopesOf(error)}). Crie um app só de leitura.`;
    case 'shopify.token_too_powerful':
      return `O app de escrita tem escopo além de write_products (${scopesOf(error)}). Crie um app só com write_products.`;
    case 'shopify.scope_missing':
      return app === 'read'
        ? 'Falta escopo no app de leitura: read_products e read_inventory. Ajuste e instale de novo.'
        : 'Falta o escopo write_products no app de escrita. Ajuste e instale de novo.';
    case 'shopify.shop_mismatch':
      return 'A loja que respondeu não é a do endereço salvo. Confira o endereço .myshopify.com.';
    case 'shopify.currency_mismatch':
      return 'A loja não está em dólar (USD). O Alfred só opera em USD.';
    default:
      return `A Shopify recusou (${error.code}).`;
  }
}

const shopifyShop: Probe = async (env) => {
  try {
    const config = loadSchedulerConfig(env);
    const off = offMessage(config.integrations.find((i) => i.integration === 'shopify'));
    if (off !== null || config.shopify.mode === 'off') {
      return { ok: false, message: off ?? 'A loja não está conectada.' };
    }
    const reader = createShopifyReaderFor(config.shopify, { pageSize: 1, logger: noopLogger });
    // Com Client ID + secret, isto primeiro troca os dois por um token (ADR-058); depois confere a loja, a moeda e que o token NÃO escreve.
    const shop = await reader.shop();
    return { ok: true, message: `Conectada: ${shop.domain}, escopos de leitura conferidos.` };
  } catch (error) {
    if (error instanceof ConfigError) return { ok: false, message: CONFIG_PROBLEM };
    if (isShopifyError(error)) return { ok: false, message: shopifyRefusalMessage(error, 'read') };
    throw error;
  }
};

const metaAccounts: Probe = async (env) => {
  try {
    const config = loadSchedulerConfig(env);
    const off = offMessage(config.integrations.find((i) => i.integration === 'meta'));
    if (off !== null) return { ok: false, message: off };
    const reader = createMetaReaderFor(config.meta);
    if (reader === null) {
      return { ok: false, message: 'A conta de anúncios ainda não está conectada.' };
    }
    const accounts = await reader.listAccounts();
    return {
      ok: true,
      message:
        accounts.length === 1
          ? 'A Meta respondeu: 1 conta legível.'
          : `A Meta respondeu: ${accounts.length} contas legíveis.`,
    };
  } catch (error) {
    if (error instanceof ConfigError) return { ok: false, message: CONFIG_PROBLEM };
    if (isMetaError(error)) return { ok: false, message: `A Meta recusou (${error.code}).` };
    throw error;
  }
};

/** ADR-074: o token de LEITURA da Página lê a lista de posts (a chamada que o Jarvis usa); nada é publicado nem enviado. */
const metaPosts: Probe = async (env) => {
  try {
    const config = loadSchedulerConfig(env);
    const off = offMessage(config.integrations.find((i) => i.integration === 'meta_social_posts'));
    if (off !== null) return { ok: false, message: off };
    const meta = createSchedulerMetaPosts(config.metaSocialPosts);
    if (meta === null) return { ok: false, message: 'A Página ainda não está conectada.' };
    const posts = await meta.reader.listRecentPosts(5);
    return {
      ok: true,
      message:
        posts.length === 1
          ? 'A Meta respondeu: 1 post recente legível.'
          : `A Meta respondeu: ${String(posts.length)} posts recentes legíveis.`,
    };
  } catch (error) {
    if (error instanceof ConfigError) return { ok: false, message: CONFIG_PROBLEM };
    if (isMetaSocialError(error)) {
      return {
        ok: false,
        message:
          error.reason === 'unauthorized'
            ? 'A Meta recusou o token de leitura da Página.'
            : error.retryable
              ? 'A Meta não respondeu agora.'
              : 'A Meta não devolveu os posts: confira se o Instagram está ligado à Página.',
      };
    }
    throw error;
  }
};

/** O que o agendador sabe testar hoje. Campo fora desta lista não tem botão "Testar" (`testReader` ausente no catálogo). */
export const SCHEDULER_PROBES: Readonly<Record<string, Probe>> = {
  'shopify.token_read': shopifyShop,
  'shopify.shop_domain': shopifyShop,
  'shopify.client_id': shopifyShop,
  'shopify.client_secret': shopifyShop,
  'meta.token_read': metaAccounts,
  'meta.ad_account_id': metaAccounts,
  'meta_social.page_token_read': metaPosts,
};
