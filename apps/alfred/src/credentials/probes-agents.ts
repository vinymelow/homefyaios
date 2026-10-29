/**
 * O "testar conexão" que o processo dos agentes faz (M11, T-1116): o token de leitura da Apify (`GET /v2/users/me`; não roda ator nem gasta
 * crédito). Com conectores falsos, a Apify falsa de processo confere só o formato (INV-013).
 */
import { checkApifyToken, fakeApifyCheck } from '../connectors/apify/account';
import { ConfigError, loadAgentsConfig } from '../config';
import type { Probe } from './tester';

const apifyUser: Probe = async (env) => {
  let config;
  try {
    config = loadAgentsConfig(env);
  } catch (error) {
    if (error instanceof ConfigError)
      return { ok: false, message: 'A configuração dos agentes não fecha com este token.' };
    throw error;
  }
  const token = env.APIFY_TOKEN_READ?.trim() ?? '';
  if (token === '') return { ok: false, message: 'Sem token da Apify.' };
  return config.connectorsMode === 'real' ? checkApifyToken({ token }) : fakeApifyCheck(token);
};

export const AGENTS_PROBES: Readonly<Record<string, Probe>> = {
  'apify.token_read': apifyUser,
};
