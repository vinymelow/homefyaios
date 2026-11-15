/**
 * Marco M7, retro semanal do A8, de ponta a ponta (ROADMAP T-709 a T-715; AGENTS-MANUAL §13; G-176, G-177): Chromium de verdade com passkey virtual,
 * Jarvis em build de produção, Alfred (API, agendador e AGENTES), Postgres 17 e a Meta FALSA. O A8 roda em modo falso (roteiro, sem modelo, sem custo).
 *
 * O arquivo prova, na ordem:
 *   - a tela Anúncios, sem retro nenhuma, diz quando ela roda e não inventa número;
 *   - a ocorrência semanal, o agendador calcula a semana (gasto da Meta falsa, só dias fechados, só o nível do conjunto) e o processo dos agentes
 *     roda o A8: nasce UM relatório em `insight_reports`, sem produto, sem artefato, com a margem EXATA do motor (INV-010) e o evento no Ledger;
 *   - a tela mostra o que o motor calculou (dólares a partir dos centavos), as três frases e o que o A8 não viu;
 *   - repetir a janela não roda de novo (nem gasta modelo);
 *   - a tela é acessível nos dois temas e a primeira carga cabe em 250 KB (INV-023).
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  o A8 não tem ferramenta de escrita em conta nenhuma (a Meta falsa não recebeu nenhuma escrita);
 *   INV-005  a saída do A8 é o JSON do contrato, validado; o número que não vem do motor é recusado;
 *   INV-009  o relatório e o evento estão no Ledger;
 *   INV-010  dinheiro em centavos inteiros;
 *   INV-011  sem dado a retro diz o que falta e não inventa (testado no banco: tests de `prepare`).
 */
import { addDays, localDate } from '@homefy/core';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { retroWindow } from '../../apps/alfred/src/insights/week-data';
import { bootstrapCode } from '../stack/cli';
import { enqueueAdsIngest, ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { FAKE_META_ACCOUNT } from '../stack/env';
import { metaState, resetMeta, seedMetaEntity, seedMetaMetric } from '../stack/fake-meta';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
const STORE_TZ = 'America/Denver';
/** Da coleta ao relatório: a ingestão, o agendador, a fila e o processo dos agentes. */
const RETRO_BUDGET_MS = 120_000;
const INGEST_BUDGET_MS = 60_000;
const SPEND_PER_DAY_CENTS = 1_000;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;
let expectedSpendCents = 0;
const window = retroWindow(new Date(), STORE_TZ);

const reports = () =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      window_key: string;
      contribution_cents: string;
      content: {
        margin_view: Record<string, unknown>;
        owner_note: string[];
        data_gaps: string[];
        funnel_findings: unknown[];
        proposed_lessons: unknown[];
      };
      produced_by_task: string;
    }>(
      `SELECT id, window_key, contribution_cents::text, content, produced_by_task FROM insight_reports WHERE kind = 'weekly_retro'`,
    );
    return rows;
  });

/** Pede a ocorrência semanal, como o agendador faria na madrugada de segunda (o relógio do teste não espera segunda-feira). */
const enqueueWeekly = () =>
  withAdminDb(async (db) => {
    await db.query(
      `INSERT INTO pgboss.job (name, data, policy) VALUES ('insights.weekly', $1::jsonb, 'short')`,
      [JSON.stringify({ dueAt: new Date().toISOString() })],
    );
  });

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (
      m.type() === 'error' &&
      !m.text().startsWith('Failed to load resource') &&
      !isSandboxedFrameNoise(m.text())
    ) {
      problems.push(`console: ${m.text()} [${m.location().url}]`);
    }
  });
  await registerNewDevice(context, page, bootstrapCode);
  await resetMeta();
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await resetMeta();
  await context.close();
});

test('sem retro nenhuma, a tela Anúncios diz quando ela roda e não mostra número', async () => {
  expect(await reports()).toEqual([]);
  await page.goto('/anuncios');
  await expect(page.getByTestId('retro-empty')).toContainText('madrugada de segunda');
  await expect(page.getByTestId('retro-margin')).toHaveCount(0);
});

test('a ocorrência semanal: o agendador calcula a semana e o A8 grava UM relatório com a margem exata do motor', async () => {
  // Uma conta com um conjunto e gasto nos dias FECHADOS da semana que a retro explica (dentro da janela de leitura da ingestão: 7 dias).
  const ids = { campaign: 'rt-c1', adset: 'rt-s1', ad: 'rt-a1' };
  await seedMetaEntity({
    id: ids.campaign,
    accountId: FAKE_META_ACCOUNT,
    level: 'campaign',
    parentId: null,
    name: 'RETRO TEST',
    status: 'PAUSED',
    dailyBudget: null,
  });
  await seedMetaEntity({
    id: ids.adset,
    accountId: FAKE_META_ACCOUNT,
    level: 'adset',
    parentId: ids.campaign,
    name: 'RETRO SET',
    status: 'PAUSED',
    dailyBudget: '15.00',
  });
  await seedMetaEntity({
    id: ids.ad,
    accountId: FAKE_META_ACCOUNT,
    level: 'ad',
    parentId: ids.adset,
    name: 'RETRO AD',
    status: 'PAUSED',
    dailyBudget: null,
  });
  const today = localDate(new Date(), STORE_TZ);
  for (let back = 6; back >= 2; back -= 1) {
    const day = addDays(today, -back);
    if (day < window.from || day > window.to) continue; // só os dias da semana explicada
    expectedSpendCents += SPEND_PER_DAY_CENTS;
    for (const entityId of [ids.adset, ids.ad]) {
      // O anúncio repete o gasto do conjunto: o motor soma só o nível do conjunto (G-177).
      await seedMetaMetric({
        entityId,
        date: day,
        spend: '10.00',
        impressions: 10_000,
        clicks: 100,
        addToCart: 5,
        checkout: 2,
        purchases: 0,
        purchaseValue: '0.00',
        frequency: '1.20',
      });
    }
  }
  await enqueueAdsIngest();
  await expect
    .poll(
      async () =>
        withAdminDb(async (db) => {
          const { rows } = await db.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id WHERE e.external_id = $1`,
            [ids.adset],
          );
          return Number(rows[0]?.n ?? 0);
        }),
      {
        timeout: INGEST_BUDGET_MS,
        intervals: [1_000],
        message: 'a ingestão não gravou as métricas',
      },
    )
    .toBeGreaterThanOrEqual(expectedSpendCents / SPEND_PER_DAY_CENTS);

  await enqueueWeekly();
  await expect
    .poll(async () => (await reports()).length, {
      timeout: RETRO_BUDGET_MS,
      intervals: [1_000],
      message: 'a retro não foi gravada',
    })
    .toBe(1);

  const [report] = await reports();
  expect(report?.window_key).toBe(window.windowKey);
  // O gasto que OUTROS arquivos deste mesmo banco deixaram nos dias da semana explicada (o m6 semeia um dia fechado de 2 dias atrás, que,
  // numa segunda ou terça-feira, cai na semana anterior): lido do banco, só os conjuntos (G-177), última revisão de cada dia fechado.
  const otherSpendCents = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ cents: string }>(
      `SELECT COALESCE(SUM(m.spend_cents), 0)::text AS cents
         FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id
        WHERE e.level = 'adset' AND e.external_id <> $1 AND m.day_closed
          AND m.day_label BETWEEN $2 AND $3
          AND m.revision = (SELECT max(x.revision) FROM metrics_daily x WHERE x.entity_id = m.entity_id AND x.day_start = m.day_start)`,
      [ids.adset, window.from, window.to],
    );
    return Number(rows[0]?.cents ?? 0);
  });
  expectedSpendCents += otherSpendCents; // daqui em diante vale o gasto TOTAL da semana, o que o motor, o evento e a tela mostram
  // `0 - x`, e não `-x`: num domingo (fuso da loja) nenhum dia semeado cai na semana explicada, o gasto esperado é 0 e `-0` não é igual a `0`
  // para o `toBe`/`toMatchObject` (G-219).
  const expectedContributionCents = 0 - expectedSpendCents;
  // A margem é a do motor: sem pedido na semana, receita zero e a contribuição é só o gasto, com sinal negativo (centavos inteiros).
  expect(report?.content.margin_view).toMatchObject({
    revenue_cents: 0,
    ad_spend_cents: expectedSpendCents,
    contribution_cents: expectedContributionCents,
  });
  expect(Number(report?.contribution_cents)).toBe(expectedContributionCents);
  expect(report?.content.owner_note).toHaveLength(3);
  // O que o A8 não tinha ferramenta para ver vai para `data_gaps`, e ele não afirma achado nenhum (INV-011).
  expect(report?.content.data_gaps.length).toBeGreaterThan(0);
  expect(report?.content.funnel_findings).toEqual([]);
  expect(report?.content.proposed_lessons).toEqual([]);

  // A tarefa não tem produto nem passo de playbook, e nenhum artefato nasceu dela (G-176).
  await withAdminDb(async (db) => {
    const { rows: tasks } = await db.query<{
      product_id: string | null;
      step_id: string | null;
      agent: string;
      status: string;
    }>('SELECT product_id, step_id, agent, status FROM agent_tasks WHERE id = $1', [
      report?.produced_by_task,
    ]);
    expect(tasks[0]).toEqual({ product_id: null, step_id: null, agent: 'A8', status: 'succeeded' });
    const { rows: artifacts } = await db.query(
      'SELECT 1 FROM artifacts WHERE produced_by_task = $1',
      [report?.produced_by_task],
    );
    expect(artifacts).toHaveLength(0);
  });

  // O Ledger: o relatório, como o A8.
  const created = await ledgerSince(ledgerBefore, 'insight.report.created');
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({
    actor: 'agent:A8',
    subjectType: 'insight_report',
    subjectId: report?.id,
  });
  expect(created[0]?.payload).toMatchObject({
    kind: 'weekly_retro',
    windowKey: window.windowKey,
    contributionCents: expectedContributionCents,
  });

  // INV-001: o A8 só lê. A Meta falsa não recebeu nenhuma escrita desde o começo deste arquivo.
  expect((await metaState()).calls.filter((c) => c.token === 'write')).toEqual([]);
});

test('a tela mostra o que o motor calculou: dólares a partir dos centavos, as três frases e o que faltou ver', async () => {
  await page.goto('/anuncios');
  const dollars = (cents: number) => `US$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
  await expect(page.getByTestId('retro-headline')).toContainText(dollars(expectedSpendCents));
  const margin = page.getByTestId('retro-margin');
  await expect(margin).toContainText(dollars(expectedSpendCents)); // os anúncios
  // Sem pedido na semana, a contribuição é só o gasto com sinal negativo (ou zero, se nenhum dia da semana caiu na janela de leitura da ingestão).
  await expect(page.getByTestId('retro-contribution')).toContainText(
    `${expectedSpendCents === 0 ? '' : '-'}${dollars(expectedSpendCents)}`,
  );
  await expect(page.getByTestId('retro-note').getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('retro-gaps')).toContainText('Faltou ver');
  // A Meta falsa não recebeu escrita, e a tela não tem botão que execute nada a partir da retro: o único é "Ajustar" (o caminho de
  // "Reportar falha", M11/ADR-055 §2), que só grava a queixa do dono para a próxima retro.
  await expect(page.getByTestId('retro').getByRole('button')).toHaveText(['Ajustar']);
});

test('repetir a janela não roda de novo: continua UM relatório e UMA tarefa do A8', async () => {
  await enqueueWeekly();
  // Dá tempo de o agendador consumir e, se algo estivesse errado, de o A8 rodar de novo.
  await new Promise((resolve) => setTimeout(resolve, 8_000));
  expect(await reports()).toHaveLength(1);
  const tasks = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM agent_tasks WHERE agent = 'A8'",
    );
    return Number(rows[0]?.n ?? 0);
  });
  expect(tasks).toBe(1);
  expect(await ledgerSince(ledgerBefore, 'insight.report.created')).toHaveLength(1);
});

test('a tela é acessível nos dois temas, cabe no orçamento de JavaScript e o console ficou limpo', async () => {
  await page.goto('/anuncios');
  await expect(page.getByTestId('retro-headline')).toBeVisible();
  await expectAccessible(page, 'Anúncios com a retro');
  const bytes = await firstLoadScriptBytes(context, '/anuncios', async (p) => {
    await expect(p.getByTestId('retro-headline')).toBeVisible();
  });
  expect(bytes, `JS da primeira carga: ${bytes} bytes`).toBeLessThanOrEqual(
    FIRST_LOAD_BUDGET_BYTES,
  );
  expect(problems).toEqual([]);
});
