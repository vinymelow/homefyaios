/**
 * O token de acesso da API da Kling: um JWT HS256 assinado com a chave secreta, de vida curta (a chave de acesso vai em `iss`). Código
 * puro sobre `node:crypto`, sem biblioteca: são três segmentos em base64url. A chave secreta nunca sai deste arquivo (INV-008).
 */
import { createHmac } from 'node:crypto';

const b64url = (value: Buffer | string): string => Buffer.from(value).toString('base64url');

export interface KlingJwtOptions {
  accessKey: string;
  secretKey: string;
  /** Segundos de vida do token (padrão 1.800, o que a documentação mostra). */
  ttlSeconds?: number;
  now?: Date;
}

export function signKlingJwt(options: KlingJwtOptions): string {
  const now = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  // `nbf` cinco segundos antes de agora: um relógio ligeiramente atrasado do lado da Kling não recusa o token novo.
  const payload = b64url(
    JSON.stringify({
      iss: options.accessKey,
      exp: now + (options.ttlSeconds ?? 1_800),
      nbf: now - 5,
    }),
  );
  const signature = createHmac('sha256', options.secretKey).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64url(signature)}`;
}
