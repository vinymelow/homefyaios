/**
 * As chamadas de LEITURA do "testar conexão" que o agendador faz (T-707; ADR-045 ponto 8). Cada uma monta o conector com a configuração
 * que o ambiente fundido com o cofre dá (a mesma de um boot novo) e faz a chamada mais barata que prova que o token vale. Nenhuma
 * escreve na conta (INV-001) e nenhuma repete o que a plataforma disse (INV-004): a mensagem é fixa ou só leva contagem.
 */
import { isMetaError } from '../connectors/meta';
import { createMetaReaderFor } from '../connectors/meta';
import { createShopifyReaderFor } from '../connectors/shopify';
import { isShopifyError } from '../connectors/shopify/errors';
import { ConfigError, loadSchedulerConfig } from '../config';
import { noopLogger } from '../lib/logger';
import { offMessage } from '../system/integrations';
import type { Probe } from './tester';

const CONFIG_PROBLEM = 'A configuração do agendador não fecha com esta credencial.';

const shopifyShop: Probe = async (env) => {
  try {
    const config = loadSchedulerConfig(env);
    const off = offMessage(config.integrations.find((i) => i.integration === 'shopify'));
    if (off !== null || config.shopify.mode === 'off') {
      return { ok: false, message: off ?? 'A loja não está conectada.' };
    }
    const reader = createShopifyReaderFor(config.shopify, { pageSize: 1, logger: noopLogger });
    await reader.shop(); // confere a loja, a moeda e que o token NÃO escreve
    return { ok: true, message: 'A loja respondeu à leitura, e o token não escreve.' };
  } catch (error) {
    if (error instanceof ConfigError) return { ok: false, message: CONFIG_PROBLEM };
    if (isShopifyError(error)) return { ok: false, message: `A Shopify recusou (${error.code}).` };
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

/** O que o agendador sabe testar hoje. Campo fora desta lista não tem botão "Testar" (`testReader` ausente no catálogo). */
export const SCHEDULER_PROBES: Readonly<Record<string, Probe>> = {
  'shopify.token_read': shopifyShop,
  'shopify.shop_domain': shopifyShop,
  'meta.token_read': metaAccounts,
  'meta.ad_account_id': metaAccounts,
};
