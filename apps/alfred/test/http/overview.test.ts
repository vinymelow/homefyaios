/** `GET /api/overview` (Núcleo) e `GET /api/ledger` (auditoria, paginada por cursor). */
import { LedgerPage, OverviewResponse } from '@homefy/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { emitMany, emitSample } from '../helpers';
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

describe('GET /api/overview', () => {
  it('exige sessão', async () => {
    expect((await get(t, '/api/overview')).statusCode).toBe(401);
  });

  it('devolve ambiente, modo dos conectores, kill switch e pulso do Ledger, no formato do contrato', async () => {
    await emitMany(t.pool, 3);

    const res = await get(t, '/api/overview', cookie);

    expect(res.statusCode).toBe(200);
    const body = OverviewResponse.parse(res.json());
    expect(body).toMatchObject({
      environment: 'local',
      connectorsMode: 'fake', // INV-013: o Jarvis mostra sempre se há conector real
      killswitch: { level: 0 },
    });
    expect(body.ledger.eventsLast24h).toBeGreaterThanOrEqual(3);
    expect(body.ledger.head).toBeGreaterThanOrEqual(body.ledger.eventsLast24h);
  });

  it('sem cartões esperando, o bloco de decisões diz zero e não inventa idade nem prazo', async () => {
    const body = OverviewResponse.parse((await get(t, '/api/overview', cookie)).json());
    expect(body.approvals).toEqual({ open: 0, oldestRequestedAt: null, nextExpiresAt: null });
  });

  it('reflete o kill switch assim que muda', async () => {
    await apiPost(t, '/api/killswitch', { level: 2, reason: 'teste do Núcleo' }, { cookie });
    const body = OverviewResponse.parse((await get(t, '/api/overview', cookie)).json());
    expect(body.killswitch).toMatchObject({
      level: 2,
      changedBy: 'operator',
      reason: 'teste do Núcleo',
    });
  });
});

describe('GET /api/ledger', () => {
  it('exige sessão', async () => {
    expect((await get(t, '/api/ledger')).statusCode).toBe(401);
  });

  it('lista do mais novo para o mais antigo, 20 por padrão, com cursor para a próxima página', async () => {
    await emitMany(t.pool, 45);

    const first = LedgerPage.parse((await get(t, '/api/ledger', cookie)).json());
    expect(first.items).toHaveLength(20);
    const seqs = first.items.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
    expect(first.nextCursor).toBe(String(seqs.at(-1)));

    const second = LedgerPage.parse(
      (await get(t, `/api/ledger?cursor=${first.nextCursor}`, cookie)).json(),
    );
    expect(second.items).toHaveLength(20);
    expect(Math.max(...second.items.map((e) => e.seq))).toBeLessThan(Math.min(...seqs));
  });

  it('percorre o Ledger inteiro sem repetir nem pular nada', async () => {
    const total = Number(
      (await t.db.admin.query<{ n: string }>('SELECT count(*) AS n FROM events')).rows[0]?.n,
    );
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/api/ledger?limit=17${cursor ? `&cursor=${cursor}` : ''}`;
      const page = LedgerPage.parse((await get(t, url, cookie)).json());
      seen.push(...page.items.map((e) => e.seq));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
  });

  it('filtra por tipo e por assunto', async () => {
    const mine = await emitSample(t.pool, 'shopify.order.paid', 9001);

    const byType = LedgerPage.parse(
      (await get(t, '/api/ledger?type=shopify.order.paid&limit=100', cookie)).json(),
    );
    expect(byType.items.every((e) => e.type === 'shopify.order.paid')).toBe(true);
    expect(byType.items.map((e) => e.seq)).toContain(mine.seq);

    const bySubject = LedgerPage.parse(
      (await get(t, '/api/ledger?subject=order:o-9001', cookie)).json(),
    );
    expect(bySubject.items.map((e) => e.seq)).toEqual([mine.seq]);
    expect(bySubject.nextCursor).toBeNull();
  });

  it.each([
    ['limit=0', 'limit mínimo'],
    ['limit=101', 'limit máximo'],
    ['limit=abc', 'limit não numérico'],
    ['cursor=abc', 'cursor inválido'],
    ['cursor=-1', 'cursor negativo'],
    ['type=nao.existe', 'tipo desconhecido'],
    ['subject=semdoispontos', 'assunto sem tipo:id'],
  ])('parâmetro inválido (%s: %s): 400', async (query) => {
    const res = await get(t, `/api/ledger?${query}`, cookie);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'validation.failed' });
  });

  it('é somente leitura: nenhum verbo de escrita existe na rota', async () => {
    expect((await apiPost(t, '/api/ledger', {}, { cookie })).statusCode).toBe(404);
  });
});
