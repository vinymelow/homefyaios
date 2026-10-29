/**
 * O "testar conexão" que o processo dos agentes faz (M11, T-1116): o token de leitura da Apify (`GET /v2/users/me`; não roda ator nem gasta
 * crédito). Com conectores falsos, a Apify falsa de processo confere só o formato (INV-013).
 */
import { checkAnthropicKey, fakeAnthropicCheck } from '../connectors/anthropic/account';
import { checkApifyToken, fakeApifyCheck } from '../connectors/apify/account';
import { createWinningHunterReaderFor } from '../connectors/winninghunter';
import { offMessage } from '../system/integrations';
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

/** A chave da Anthropic (T-1118): `GET /v1/models` (não roda modelo, não gasta token). */
const anthropicModels: Probe = async (env) => {
  let config;
  try {
    config = loadAgentsConfig(env);
  } catch (error) {
    if (error instanceof ConfigError)
      return { ok: false, message: 'A configuração dos agentes não fecha com esta chave.' };
    throw error;
  }
  const off = offMessage(config.integrations.find((i) => i.integration === 'anthropic'));
  if (off !== null) return { ok: false, message: off };
  const key = env.ANTHROPIC_API_KEY?.trim() ?? '';
  if (key === '') return { ok: false, message: 'Sem chave da Anthropic.' };
  return config.connectorsMode === 'real' ? checkAnthropicKey({ key }) : fakeAnthropicCheck(key);
};

/** A chave do WinningHunter (T-1118): `check_credits` (só lê o saldo; não pesquisa nem gasta crédito). */
const winningHunterCredits: Probe = async (env) => {
  let config;
  try {
    config = loadAgentsConfig(env);
  } catch (error) {
    if (error instanceof ConfigError)
      return { ok: false, message: 'A configuração dos agentes não fecha com esta chave.' };
    throw error;
  }
  const off = offMessage(config.integrations.find((i) => i.integration === 'winninghunter'));
  if (off !== null) return { ok: false, message: off };
  const reader = createWinningHunterReaderFor(config.winningHunter);
  if (reader === null) return { ok: false, message: 'O WinningHunter não está conectado.' };
  await reader.checkCredits();
  return {
    ok: true,
    message: 'O WinningHunter respondeu: a chave lê o saldo (nada foi pesquisado).',
  };
};

export const AGENTS_PROBES: Readonly<Record<string, Probe>> = {
  'apify.token_read': apifyUser,
  'anthropic.api_key': anthropicModels,
  'winninghunter.api_key': winningHunterCredits,
};
