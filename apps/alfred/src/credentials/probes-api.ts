/**
 * O "testar conexão" que a API faz (M11, T-1116; ADR-052): só a chave da Ultravox, o único campo do cofre que ela abre. Uma chamada SÓ de leitura
 * (`GET /api/accounts/me`): não cria conversa nem gasta minuto. Com conectores falsos, fala com a Ultravox falsa de rede (ou a de processo).
 */
import { MediaStoreError } from '../connectors/storage/errors';
import { PROBE_MEDIA_KEY } from '../connectors/storage/key';
import { createApiMedia } from '../connectors/storage/reader-access';
import { checkGoogleLogin } from '../auth/access-gate/probe';
import { checkUltravoxKey } from '../connectors/ultravox/account';
import { offMessage } from '../system/integrations';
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

/** A chave de LEITURA do R2 (T-1118): `HEAD` de um objeto que não existe (nada é lido nem gravado; a resposta prova que a chave abre o bucket). */
const mediaRead: Probe = async (env) => {
  let config;
  try {
    config = loadApiConfig(env);
  } catch (error) {
    if (error instanceof ConfigError)
      return { ok: false, message: 'A configuração da API não fecha com esta chave.' };
    throw error;
  }
  const off = offMessage(config.integrations.find((i) => i.integration === 'media_read'));
  if (off !== null || config.media === null)
    return { ok: false, message: off ?? 'O R2 não está conectado.' };
  try {
    await createApiMedia(config.media).head(PROBE_MEDIA_KEY);
    return { ok: true, message: 'O R2 respondeu: a chave de leitura abre o bucket.' };
  } catch (error) {
    if (error instanceof MediaStoreError)
      return { ok: false, message: `O R2 recusou (${error.reason}).` };
    throw error;
  }
};

/**
 * O login Google do domínio do Jarvis (M13; ADR-056): descoberta, chaves públicas e o ID e a chave do cliente contra o endpoint de token (com um
 * código falso). Só leitura; sem login. Falta a credencial ou o domínio: diz o que falta, em Conexões.
 */
const googleLogin: Probe = async (env) => {
  let config;
  try {
    config = loadApiConfig(env);
  } catch (error) {
    if (error instanceof ConfigError)
      return { ok: false, message: 'A configuração da API não fecha com esta credencial.' };
    throw error;
  }
  const { accessGate } = config;
  if (accessGate.publicOrigin === null) {
    return { ok: false, message: 'O domínio do Jarvis não está configurado nesta instalação.' };
  }
  const off = offMessage(config.integrations.find((i) => i.integration === 'access_gate'));
  if (
    off !== null ||
    accessGate.credentials === null ||
    accessGate.idp === null ||
    accessGate.redirectUri === null
  ) {
    return { ok: false, message: off ?? 'O login Google não está conectado.' };
  }
  return checkGoogleLogin({
    idp: accessGate.idp,
    clientId: accessGate.credentials.clientId,
    clientSecret: accessGate.credentials.clientSecret,
    redirectUri: accessGate.redirectUri,
  });
};

export const API_PROBES: Readonly<Record<string, Probe>> = {
  'google_login.client_id': googleLogin,
  'google_login.client_secret': googleLogin,
  'ultravox.api_key': ultravoxAccount,
  'r2.access_key_read': mediaRead,
};
