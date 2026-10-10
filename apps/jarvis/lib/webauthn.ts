/**
 * Passkeys no navegador (@simplewebauthn/browser). A criptografia e as regras ficam na Alfred; aqui só se conduz a
 * cerimônia do aparelho: pedir as opções, pedir ao aparelho (biometria ou PIN) e devolver a resposta.
 */
import {
  AuthSessionResponse,
  ChallengeResponse,
  LoginResponse,
  ReauthResponse,
  RegisterVerifyResponse,
} from '@homefy/contracts';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import { apiGet, apiPost, ApiError, RECENT_PASSKEY_REQUIRED, UserFacingError } from './api';

type CreationOptions = Parameters<typeof startRegistration>[0]['optionsJSON'];
type RequestOptionsJSON = Parameters<typeof startAuthentication>[0]['optionsJSON'];

/** Traduz o que o navegador diz quando o usuário cancela ou o aparelho não suporta. */
function friendly(error: unknown): Error {
  if (error instanceof ApiError || error instanceof UserFacingError) return error;
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return new UserFacingError('A confirmação foi cancelada ou demorou demais. Tente de novo.', {
      cause: error,
    });
  }
  if (name === 'InvalidStateError')
    return new UserFacingError('Este aparelho já tem uma passkey registrada.', { cause: error });
  return new UserFacingError('Não foi possível usar a passkey neste aparelho.', { cause: error });
}

export const passkeysSupported = (): boolean => browserSupportsWebAuthn();

export const fetchAuthState = () => apiGet('/auth/session', AuthSessionResponse);

/** Primeiro acesso: o código impresso por `alfred bootstrap` autoriza a primeira passkey e já abre a sessão. */
export async function registerFirstPasskey(bootstrapCode: string): Promise<void> {
  try {
    const { challengeId, options } = await apiPost(
      '/auth/register/options',
      { bootstrapCode },
      ChallengeResponse,
    );
    const response = await startRegistration({
      optionsJSON: options as unknown as CreationOptions,
    });
    await apiPost('/auth/register/verify', { challengeId, response }, RegisterVerifyResponse);
  } catch (error) {
    throw friendly(error);
  }
}

export async function loginWithPasskey(): Promise<void> {
  try {
    const { challengeId, options } = await apiPost('/auth/login/options', {}, ChallengeResponse);
    const response = await startAuthentication({
      optionsJSON: options as unknown as RequestOptionsJSON,
    });
    await apiPost('/auth/login/verify', { challengeId, response }, LoginResponse);
  } catch (error) {
    throw friendly(error);
  }
}

/** Registra OUTRO aparelho a partir de uma sessão com confirmação forte (a Alfred recusa sem ela). */
export async function addPasskey(label?: string): Promise<void> {
  try {
    const { challengeId, options } = await apiPost('/auth/register/options', {}, ChallengeResponse);
    const response = await startRegistration({
      optionsJSON: options as unknown as CreationOptions,
    });
    await apiPost(
      '/auth/register/verify',
      { challengeId, response, ...(label ? { label } : {}) },
      RegisterVerifyResponse,
    );
  } catch (error) {
    throw friendly(error);
  }
}

/** Confirmação forte: uma asserção de passkey que vale 5 minutos para as ações sensíveis. */
export async function confirmWithPasskey(): Promise<void> {
  try {
    const { challengeId, options } = await apiPost('/auth/reauth/options', {}, ChallengeResponse);
    const response = await startAuthentication({
      optionsJSON: options as unknown as RequestOptionsJSON,
    });
    await apiPost('/auth/reauth/verify', { challengeId, response }, ReauthResponse);
  } catch (error) {
    throw friendly(error);
  }
}

/**
 * Roda uma ação sensível. Se a Alfred pedir a confirmação forte, abre a biometria do aparelho (no próprio botão) e
 * repete a ação UMA vez. Sem a passkey, a ação não acontece.
 */
export async function withStrongConfirmation<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== RECENT_PASSKEY_REQUIRED) throw error;
    await confirmWithPasskey();
    return action();
  }
}
