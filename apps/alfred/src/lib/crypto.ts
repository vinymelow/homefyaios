/** Primitivas de criptografia usadas pela autenticação. Só `node:crypto`: nada de biblioteca de terceiros aqui. */
import { createHmac, randomBytes, randomInt } from 'node:crypto';

/** Token opaco e imprevisível (256 bits por padrão), em base64url. */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/**
 * HMAC-SHA256 com o segredo de sessão. O banco guarda só o resultado: quem lê a tabela `sessions` ou
 * `bootstrap_codes` não consegue fabricar um cookie nem um código. O `domain` separa os usos (um hash de sessão
 * nunca vale como hash de código; o token de voz de uma chamada, `voice-token`, não vale como nenhum dos dois).
 */
export const keyedHash = (
  secret: string,
  domain: 'session' | 'bootstrap' | 'voice-token' | 'access-email',
  value: string,
): Buffer => createHmac('sha256', secret).update(`${domain}:${value}`).digest();

/** Inteiro uniforme em `[0, max)` sem viés de módulo. */
export const randomIndex = (max: number): number => randomInt(max);
