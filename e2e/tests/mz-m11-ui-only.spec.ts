/**
 * T-1118 (ADR-053; G-184, ADR-051 ponto 2; Q-22 b): depois da instalação, TUDO pela interface. Chromium de verdade com passkey virtual, o
 * Jarvis em build de produção e uma pilha NOVA da Alfred (banco novo; API, agendador, agentes, executor e atualizador falso) SEM NENHUMA
 * credencial de plataforma, com `CONNECTIONS_REQUIRED=1`: os conectores são os falsos de rede, mas cada integração exige a credencial dela, como
 * na produção. O Jarvis enxerga a pilha nova pela porta do e2e.
 *
 * O arquivo prova, na ordem:
 *   - pilha nova sem credencial: todos os processos saudáveis (nenhum "reiniciando") e, em Configurações → Saúde, cada integração
 *     "não conectado" com o que falta em Conexões; o `/readyz` diz o mesmo;
 *   - Conexões: o endereço da loja (configuração, campo de texto, formato conferido antes da passkey) e o token de leitura entram pela tela;
 *     o agendador RECARREGA por dentro (o mesmo processo, a mesma hora de subida, `recarregou 1 vez`) e a loja liga; "Testar conexão" responde;
 *   - o WhatsApp do executor e a chave dos agentes ligam do mesmo jeito, sem reiniciar nenhum processo;
 *   - nenhum segredo no Ledger; a tela é acessível; o console ficou limpo.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  cada processo recebe só o que é dele;   INV-008  nenhum valor no Ledger nem na tela;   INV-009  cada conexão no Ledger;
 *   INV-011  sem credencial a integração fica desligada, e o processo de pé.
 */
import { randomBytes } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import pg from 'pg';
import { pointJarvisAt } from '../stack/gate';
import { COMPOSE } from '../stack/env';
import {
  FRESH_ALFRED_URL,
  freshBootstrapCode,
  startFreshStack,
  type FreshStack,
} from '../stack/fresh';
import { expectAccessible, isSandboxedFrameNoise, registerNewDevice } from './support';

/** A recarga: o vigia olha o cofre a cada 2 s nesta pilha, e o boot leva alguns segundos. */
const RELOAD_BUDGET_MS = 60_000;

test.describe.configure({ mode: 'serial' });
test.skip(COMPOSE, 'a pilha nova sobe como processos: só na pilha nativa');

let stack: FreshStack;
let context: BrowserContext;
let page: Page;
const problems: string[] = [];
const pids: Record<string, number | undefined> = {};
const typed: string[] = [];

const ledger = async (types: string[]) => {
  const db = new pg.Pool({ connectionString: stack.adminUrl, max: 1 });
  try {
    return (
      await db.query<{ type: string; subject_id: string; payload: unknown }>(
        'SELECT type, subject_id, payload FROM events WHERE type = ANY($1) ORDER BY seq',
        [types],
      )
    ).rows;
  } finally {
    await db.end();
  }
};

/** A tela Saúde relê sozinha; o teste recarrega até ver o estado pedido. */
async function untilIntegration(process: string, integration: string, state: 'on' | 'off') {
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId(`integration-${process}-${integration}`)).toHaveAttribute(
      'data-state',
      state,
      { timeout: 2_000 },
    );
  }).toPass({ timeout: RELOAD_BUDGET_MS });
}

async function save(id: string, value: string): Promise<void> {
  typed.push(value);
  await page.getByTestId(`input-${id}`).fill(value);
  await page.getByTestId(`save-${id}`).click(); // passkey recente (o autenticador virtual a dá)
  await expect(page.getByTestId(`saved-${id}`)).toContainText('versão 1');
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stack = await startFreshStack();
  for (const [name, proc] of Object.entries(stack.procs)) pids[name] = proc.child.pid;
  await pointJarvisAt(Number(new URL(FRESH_ALFRED_URL).port));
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
  await registerNewDevice(context, page, () => freshBootstrapCode(stack.apiEnv));
});

test.afterAll(async () => {
  await context?.close();
  await pointJarvisAt(null).catch(() => undefined);
  await stack?.close();
});

test('pilha nova sem credencial: todos os processos de pé e cada integração "não conectado", com o que falta', async () => {
  await page.goto('/settings');
  const health = page.getByTestId('health-panel');
  await expect(health.getByTestId('health-processes')).toContainText('alfred-executor · saudável');
  await expect(health.getByTestId('health-processes')).not.toContainText('reiniciando');
  for (const process of ['alfred-api', 'alfred-scheduler', 'alfred-agents', 'alfred-executor']) {
    await expect(page.getByTestId(`integrations-${process}`)).toBeVisible();
    await expect(page.getByTestId(`integrations-${process}`)).toHaveAttribute('data-reloads', '0');
  }
  const off = [
    ['alfred-api', 'shopify_webhooks', 'Shopify'],
    ['alfred-api', 'whatsapp_inbound', 'WhatsApp (Evolution)'],
    ['alfred-scheduler', 'shopify', 'Shopify'],
    ['alfred-agents', 'anthropic', 'Claude (agentes)'],
    ['alfred-executor', 'shopify', 'Shopify'],
    ['alfred-executor', 'whatsapp', 'WhatsApp (Evolution)'],
    ['alfred-executor', 'storage', 'Armazenamento (R2)'],
  ] as const;
  for (const [process, integration, service] of off) {
    const row = page.getByTestId(`integration-${process}-${integration}`);
    await expect(row).toHaveAttribute('data-state', 'off');
    await expect(row).toContainText('não conectado');
    await expect(row).toContainText(`Falta em Conexões: ${service}`);
  }
  // Os processos continuam os mesmos (nenhum caiu nem reiniciou).
  for (const proc of Object.values(stack.procs)) expect(proc.child.exitCode).toBeNull();

  // O /readyz da API diz o mesmo, em texto, e a API está pronta (integração desligada não é falha).
  const ready = await fetch(`${FRESH_ALFRED_URL}/readyz`);
  expect(ready.status).toBe(200);
  const body = (await ready.json()) as { integrations: Record<string, Record<string, string>> };
  expect(body.integrations['alfred-scheduler']?.shopify).toBe(
    'não conectado (falta shopify.shop_domain, shopify.client_id, shopify.client_secret)',
  );
  await expectAccessible(page, '/settings (integrações desligadas)');
});

test('Conexões: o endereço e o token da loja entram pela tela e o agendador liga a loja SEM reiniciar', async () => {
  test.setTimeout(150_000);
  const before = await page
    .getByTestId('integrations-alfred-scheduler')
    .getAttribute('data-started-at');
  await page.goto('/conexoes');
  await expect(page.getByTestId('connections-reload-note')).toContainText('sem reiniciar');

  // Configuração não é segredo: campo de texto com exemplo, e o formato é conferido antes de pedir a passkey.
  const domain = page.getByTestId('input-shopify.shop_domain');
  await expect(domain).toHaveAttribute('type', 'text');
  await domain.fill('minha-loja.com.br');
  await expect(page.getByTestId('invalid-shopify.shop_domain')).toContainText('exemplo');
  await expect(page.getByTestId('save-shopify.shop_domain')).toBeDisabled();
  await save('shopify.shop_domain', 'homefy-fixture.myshopify.com');
  await save('shopify.token_read', `shpat_${randomBytes(16).toString('hex')}`);

  await page.goto('/settings');
  await untilIntegration('alfred-scheduler', 'shopify', 'on');
  const scheduler = page.getByTestId('integrations-alfred-scheduler');
  await expect(scheduler).toContainText('sem reiniciar');
  expect(Number(await scheduler.getAttribute('data-reloads'))).toBeGreaterThanOrEqual(1);
  expect(await scheduler.getAttribute('data-started-at')).toBe(before);
  expect(stack.procs.scheduler.child.exitCode).toBeNull();
  expect(stack.procs.scheduler.child.pid).toBe(pids.scheduler);
  // O executor também recebeu o endereço, mas ainda falta o token de escrita: segue desligado, dizendo isso.
  await expect(page.getByTestId('integration-alfred-executor-shopify')).toContainText('Shopify');

  // "Testar conexão" do token de leitura: o agendador lê a loja falsa (só leitura).
  await page.goto('/conexoes');
  // O pedido entra na fila do agendador (202); se o clique caiu antes de a tela ligar o botão, tenta de novo (um pedido já na fila é 409).
  await expect(async () => {
    const requested = page.waitForResponse(
      (r) => r.url().endsWith('/api/credentials/shopify/token_read/test'),
      { timeout: 5_000 },
    );
    await page.getByTestId('test-run-shopify.token_read').click();
    expect([202, 409]).toContain((await requested).status());
  }).toPass({ timeout: 30_000 });
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId('test-shopify.token_read')).toContainText('deu certo', {
      timeout: 2_000,
    });
  }).toPass({ timeout: RELOAD_BUDGET_MS });
});

test('o WhatsApp do executor e a chave dos agentes ligam do mesmo jeito, e nenhum processo reinicia', async () => {
  test.setTimeout(150_000);
  await page.goto('/conexoes');
  await save('evolution.url', 'https://evolution.exemplo.com');
  await save('evolution.instance', 'homefy');
  await save('evolution.api_key', `evo_${randomBytes(16).toString('hex')}`);
  await save('evolution.owner_number', '+351912345678');
  await save('anthropic.api_key', `chave-${randomBytes(16).toString('hex')}`);

  await page.goto('/settings');
  await untilIntegration('alfred-executor', 'whatsapp', 'on');
  await untilIntegration('alfred-api', 'whatsapp_inbound', 'on');
  await untilIntegration('alfred-agents', 'anthropic', 'on');
  for (const [name, proc] of Object.entries(stack.procs)) {
    expect(proc.child.exitCode, name).toBeNull();
    expect(proc.child.pid, name).toBe(pids[name]);
  }
  expect(
    Number(await page.getByTestId('integrations-alfred-executor').getAttribute('data-reloads')),
  ).toBeGreaterThanOrEqual(1);
  await expectAccessible(page, '/settings (integrações ligadas)');
});

test('cada conexão no Ledger, sem nenhum valor (INV-008, INV-009)', async () => {
  const events = await ledger(['credential.connected', 'credential.tested']);
  expect(events.filter((e) => e.type === 'credential.connected').map((e) => e.subject_id)).toEqual([
    'shopify.shop_domain',
    'shopify.token_read',
    'evolution.url',
    'evolution.instance',
    'evolution.api_key',
    'evolution.owner_number',
    'anthropic.api_key',
  ]);
  const text = JSON.stringify(events);
  for (const value of typed) {
    if (value.length >= 16) expect(text).not.toContain(value);
  }
});

test('o console ficou limpo', () => {
  expect(problems).toEqual([]);
});
