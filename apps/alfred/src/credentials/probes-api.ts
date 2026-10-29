/**
 * O "testar conexão" que a API faz (M11, T-1116; ADR-052): só a chave da Ultravox, o único campo do cofre que ela abre. Uma chamada SÓ de leitura
 * (`GET /api/accounts/me`): não cria conversa nem gasta minuto. Com conectores falsos, fala com a Ultravox falsa de rede (ou a de processo).
 */
import { checkUltravoxKey } from '../connectors/ultravox/account';
import { ConfigError, loadApiConfig } from '../config';
import type { Probe } from './tester';

const ultravoxAccount: Probe = async (env) => {
  let config;
  try {
    config = loadApiConfig(env);
  } catch (error) {
    if (error instanceof ConfigError)
      return { ok: false, message: 'A configuração da API não fecha com esta chave.' };
    throw error;
  }
  const key = env.ULTRAVOX_API_KEY?.trim() ?? '';
  if (key === '') return { ok: false, message: 'Sem chave da Ultravox.' };
  if (config.voice.mode === 'real') return checkUltravoxKey({ key, origin: config.voice.apiUrl });
  if (config.voice.fakeUrl !== null) return checkUltravoxKey({ key, origin: config.voice.fakeUrl });
  return key.startsWith('invalid')
    ? { ok: false, message: 'A Ultravox recusou a chave.' }
    : { ok: true, message: 'A Ultravox (falsa) respondeu: a chave chegou à API.' };
};

export const API_PROBES: Readonly<Record<string, Probe>> = {
  'ultravox.api_key': ultravoxAccount,
};
