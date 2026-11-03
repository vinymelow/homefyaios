/**
 * Conferência de sessão no SERVIDOR do Next (§12.1: "Componentes de servidor só montam a casca e conferem a sessão").
 * Repassa o cookie do navegador à Alfred por uma chamada servidor-a-servidor; o endereço interno nunca vai ao cliente.
 * Este arquivo não pode ser importado por componente de cliente (conferido em test/public-env.test.ts).
 */
import { AuthSessionResponse } from '@homefy/contracts';
import { cookies, headers } from 'next/headers';

const alfredUrl = (): string => process.env.ALFRED_INTERNAL_URL ?? 'http://127.0.0.1:3001';

export type SessionCheck =
  | { kind: 'ok'; session: Extract<AuthSessionResponse, { authenticated: true }> }
  | { kind: 'anonymous'; bootstrapRequired: boolean; passkeysElsewhere: boolean }
  | { kind: 'unreachable' };

export async function checkSession(): Promise<SessionCheck> {
  const cookie = (await cookies()).toString();
  // O endereço em que o navegador abriu o Jarvis (a Tailscale ou o domínio): a Alfred escolhe com ele o RP ID da passkey (ADR-056). O Next não
  // repassa o Host do navegador numa chamada servidor-a-servidor; sem isto a Alfred acharia que todo mundo está na Tailscale.
  const incoming = await headers();
  const host = incoming.get('x-forwarded-host') ?? incoming.get('host');
  try {
    const res = await fetch(`${alfredUrl()}/auth/session`, {
      headers: { cookie, ...(host ? { 'x-forwarded-host': host } : {}) },
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return { kind: 'unreachable' };
    const body = AuthSessionResponse.parse(await res.json());
    return body.authenticated
      ? { kind: 'ok', session: body }
      : {
          kind: 'anonymous',
          bootstrapRequired: body.bootstrapRequired,
          passkeysElsewhere: body.passkeysElsewhere === true,
        };
  } catch {
    return { kind: 'unreachable' };
  }
}
