/**
 * Um servidor de teste COM o portão Google: o `buildServer` de produção ligado ao Google FALSO local (`connectors/google-login/fake`), que assina
 * o `id_token` com uma chave de teste. O "navegador" é o `inject()`: guarda os cookies de cada passo como o navegador faria.
 */
import type { LightMyRequestResponse } from 'fastify';
import type { FakeGoogle, FakeIdentity } from '../../src/connectors/google-login/fake/server';
import type { FakeGoogleService } from '../../src/connectors/google-login/fake/service';
import { FLOW_COOKIE, GATE_COOKIE } from '../../src/auth/access-gate/cookies';
import { createTestApp, type TestApp, type TestAppOptions } from '../http/app';
import {
  CALLBACK,
  CLIENT_ID,
  CLIENT_SECRET,
  GATE_HOST,
  GATE_ORIGIN,
  OWNER_EMAIL,
  freePort,
  startFakeGoogleForTest,
} from './fake-google';

export { CALLBACK, CLIENT_ID, CLIENT_SECRET, GATE_HOST, GATE_ORIGIN, OWNER_EMAIL, freePort };

export interface GateApp extends TestApp {
  google: FakeGoogle;
  service: FakeGoogleService;
  /** Põe e-mails na lista (direto no banco: o caminho pela tela tem o seu teste). */
  allow(...emails: string[]): Promise<void>;
  /** Faz o que o navegador faz de `/auth/google/start` até o retorno do callback, com as pausas que o teste quiser. */
  signIn(identity: FakeIdentity | null, options?: SignInOptions): Promise<SignIn>;
}

export interface SignInOptions {
  host?: string;
  /** Troca o `state` que volta do Google (ataque). */
  state?: string;
  /** Não manda o cookie do fluxo no callback (login CSRF). */
  dropFlowCookie?: boolean;
}

export interface SignIn {
  start: LightMyRequestResponse;
  authorizeUrl: string;
  callback: LightMyRequestResponse;
  callbackUrl: string;
  flowCookie: string | undefined;
  /** O valor do cookie do portão, se o callback o emitiu. */
  gateCookie: string | undefined;
}

export async function createGateApp(
  options: TestAppOptions & { fakeApp?: Partial<{ redirectUris: string[] }> } = {},
): Promise<GateApp> {
  const { google, service, origin } = await startFakeGoogleForTest(options.fakeApp?.redirectUris);
  const t = await createTestApp({
    ...options,
    env: {
      JARVIS_PUBLIC_ORIGIN: GATE_ORIGIN,
      GOOGLE_LOGIN_CLIENT_ID: CLIENT_ID,
      GOOGLE_LOGIN_CLIENT_SECRET: CLIENT_SECRET,
      GOOGLE_LOGIN_FAKE_URL: origin,
      ...options.env,
    },
  });

  const app: GateApp = {
    ...t,
    google,
    service,
    async close() {
      await t.close();
      await service.close();
    },
    async allow(...emails) {
      for (const email of emails) {
        await t.db.admin.query(
          `INSERT INTO access_allowed_emails (email) VALUES ($1)
             ON CONFLICT (email) DO UPDATE SET removed_at = NULL`,
          [email],
        );
      }
    },
    async signIn(identity, opts = {}) {
      const host = opts.host ?? GATE_HOST;
      google.signInAs(identity);
      const start = await t.app.inject({
        method: 'GET',
        url: '/auth/google/start',
        headers: { host },
      });
      const authorizeUrl = String(start.headers.location ?? '');
      const flowCookie = start.cookies.find((c) => c.name === FLOW_COOKIE)?.value;
      // O portão fechado nem começa o fluxo (503, sem redirecionamento ao Google).
      if (authorizeUrl === '') {
        return {
          start,
          authorizeUrl,
          callback: start,
          callbackUrl: '',
          flowCookie,
          gateCookie: undefined,
        };
      }
      // O navegador segue o redirecionamento ao Google (falso), que devolve o código ao nosso callback.
      const consent = await fetch(authorizeUrl, { redirect: 'manual' });
      const callbackUrl = consent.headers.get('location') ?? '';
      const parsed = new URL(callbackUrl || CALLBACK);
      if (opts.state !== undefined) parsed.searchParams.set('state', opts.state);
      const callback = await t.app.inject({
        method: 'GET',
        url: `${parsed.pathname}${parsed.search}`,
        headers: {
          host,
          ...(flowCookie && !opts.dropFlowCookie ? { cookie: `${FLOW_COOKIE}=${flowCookie}` } : {}),
        },
      });
      return {
        start,
        authorizeUrl,
        callback,
        callbackUrl,
        flowCookie,
        gateCookie: callback.cookies.find((c) => c.name === GATE_COOKIE)?.value,
      };
    },
  };
  return app;
}

/** A requisição ao host do domínio, como o navegador: com o cookie do portão se houver. */
export const onGate = (cookie?: string, extra: Record<string, string> = {}) => ({
  host: GATE_HOST,
  ...(cookie ? { cookie: `${GATE_COOKIE}=${cookie}` } : {}),
  ...extra,
});
