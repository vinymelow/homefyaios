/**
 * `GET /api/dashboard` (ADR-069; T-1532): exige sessão, aceita só os períodos conhecidos e devolve o contrato do Painel.
 */
import { DashboardResponse } from '@homefy/contracts/dashboard';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let t: TestApp;
let cookie: string;

beforeAll(async () => {
  t = await createTestApp();
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
});

describe('GET /api/dashboard', () => {
  it('exige sessão', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/api/dashboard' });
    expect(response.statusCode).toBe(401);
  });

  it('sem período, é hoje; com 7d, sete dias no fuso da loja', async () => {
    const today = await get(t, '/api/dashboard', cookie);
    expect(today.statusCode).toBe(200);
    const body = DashboardResponse.parse(today.json());
    expect(body.period.key).toBe('today');
    expect(body.period.from).toBe(body.period.to);
    expect(body.period.timeZone).toBe(t.config.timeZones.store);

    const week = DashboardResponse.parse((await get(t, '/api/dashboard?period=7d', cookie)).json());
    expect(week.period.key).toBe('7d');
  });

  it('período desconhecido é recusado', async () => {
    const response = await get(t, '/api/dashboard?period=1y', cookie);
    expect(response.statusCode).toBe(400);
  });
});
