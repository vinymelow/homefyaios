/**
 * O Google FALSO para os testes (M13; ADR-056), sem banco: os valores de teste (claramente falsos), uma porta livre e o serviço de pé. Os testes do
 * portão (`gate-app.ts`) e o das sondas (`credentials/t1118-probes.test.ts`) usam o mesmo.
 */
import { createServer } from 'node:net';
import { FakeGoogle } from '../../src/connectors/google-login/fake/server';
import {
  startFakeGoogleService,
  type FakeGoogleService,
} from '../../src/connectors/google-login/fake/service';

export const GATE_ORIGIN = 'https://jarvis.exemplo.test';
export const GATE_HOST = 'jarvis.exemplo.test';
export const CALLBACK = `${GATE_ORIGIN}/auth/google/callback`;
/** Valores de teste, claramente falsos: o "Google Cloud" falso os conhece e o teste os usa igual (nenhum segredo de verdade). */
export const CLIENT_ID = '1234567890-fakeclient.apps.googleusercontent.com';
export const CLIENT_SECRET = 'fake-google-client-secret-not-real';
export const OWNER_EMAIL = 'dono.teste@example.com';

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

export async function startFakeGoogleForTest(
  redirectUris: readonly string[] = [CALLBACK],
): Promise<{ google: FakeGoogle; service: FakeGoogleService; origin: string }> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const google = await FakeGoogle.create({
    origin,
    app: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, redirectUris },
  });
  const service = await startFakeGoogleService({ server: google, port });
  return { google, service, origin };
}
