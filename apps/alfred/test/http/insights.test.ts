/**
 * `GET /api/insights/retro` (M7, T-713; G-176): a retro mais recente que o A8 gravou, como a tela a lê. Exige sessão; sem retro, `null`; o conteúdo
 * volta validado pelo contrato do agente; dinheiro em centavos inteiros.
 */
import { InsightRetroResponse } from '@homefy/contracts/insights';
import { uuidv7 } from '@homefy/core';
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

const content = (contribution: number) => ({
  period: { from: '2026-10-19', to: '2026-10-25', timezone: 'America/Denver' },
  headline: 'Margem positiva',
  margin_view: {
    revenue_cents: 40_000,
    cogs_cents: 12_000,
    shipping_cents: 4_500,
    fees_cents: 1_700,
    ad_spend_cents: 14_000,
    contribution_cents: contribution,
    contribution_pct: 19.5,
    mer: 2.857,
    vs_baseline: '+9,5 pontos contra a semana anterior (10,0%).',
  },
  funnel_findings: [],
  creative_findings: [],
  customer_findings: [],
  proposed_experiments: [
    {
      hypothesis: 'Trocar o gancho do c1 recupera a taxa de gancho',
      change: 'Novo gancho de dor',
      metric: 'taxa de gancho',
      min_sample: '5 mil impressões',
      duration_days: 3,
      decision_rule: 'Manter se subir 20%',
    },
  ],
  proposed_lessons: [],
  data_gaps: ['Funil por produto: ainda não há ferramenta.'],
  control_findings: null,
  audit_coverage: null,
  opportunities: null,
  owner_note: [
    'A semana deixou US$ 78,00.',
    'Contra a anterior: +9,5 pontos.',
    'Falta funil por produto.',
  ],
});

const insert = (windowKey: string, periodTo: string, contribution: number) =>
  t.db.admin.query(
    `INSERT INTO insight_reports (id, kind, window_key, period_from, period_to, headline, contribution_cents, content, content_hash)
     VALUES ($1, 'weekly_retro', $2, '2026-10-12T06:00:00Z', $3, 'Margem positiva', $4, $5::jsonb, 'h')`,
    [uuidv7(), windowKey, periodTo, contribution, JSON.stringify(content(contribution))],
  );

describe('GET /api/insights/retro', () => {
  it('exige sessão', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/api/insights/retro' });
    expect(response.statusCode).toBe(401);
  });

  it('sem retro nenhuma, devolve null', async () => {
    const response = await get(t, '/api/insights/retro', cookie);
    expect(response.statusCode).toBe(200);
    expect(InsightRetroResponse.parse(response.json())).toEqual({ retro: null });
  });

  it('devolve a retro da semana mais recente, com a margem em centavos e o que faltou ver', async () => {
    await insert('week-ending-2026-10-18', '2026-10-19T05:59:59Z', 5_000);
    await insert('week-ending-2026-10-25', '2026-10-26T05:59:59Z', 7_800);
    const { retro } = InsightRetroResponse.parse(
      (await get(t, '/api/insights/retro', cookie)).json(),
    );
    expect(retro).toMatchObject({
      windowKey: 'week-ending-2026-10-25',
      headline: 'Margem positiva',
      period: { from: '2026-10-19', to: '2026-10-25', timezone: 'America/Denver' },
      margin: { revenueCents: 40_000, contributionCents: 7_800, contributionPct: 19.5, mer: 2.857 },
    });
    expect(retro?.ownerNote).toHaveLength(3);
    expect(retro?.dataGaps).toEqual(['Funil por produto: ainda não há ferramenta.']);
    expect(retro?.experiments).toEqual([
      {
        hypothesis: 'Trocar o gancho do c1 recupera a taxa de gancho',
        metric: 'taxa de gancho',
        durationDays: 3,
      },
    ]);
  });
});
