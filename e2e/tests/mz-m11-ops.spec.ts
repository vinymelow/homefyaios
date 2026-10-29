/**
 * Marco M11, a operação pela interface de ponta a ponta (ROADMAP T-1113 a T-1117; ADR-051, ADR-052): Chromium de verdade com passkey virtual,
 * Jarvis em build de produção, Alfred (API, agendador, agentes) e o ATUALIZADOR FALSO (sem Docker: o teste diz, pelo arquivo de controle, qual
 * versão está publicada e quais não ficam saudáveis), Postgres de verdade.
 *
 * O arquivo prova, na ordem:
 *   - o convite de primeiro acesso: o link que `alfred invite` imprime (o mesmo do install.sh) registra a passkey de um celular novo, abre a
 *     sessão, e não serve uma segunda vez; o Ledger tem `auth.invite_issued` e `auth.passkey_registered`, sem o segredo;
 *   - Configurações → Atualizar: a versão publicada aparece; "Atualizar" (passkey) para uma versão que NÃO fica saudável VOLTA sozinho para a
 *     anterior (`system.update_rolled_back`); depois, uma versão boa fica no ar (`system.updated`), com a cópia do banco feita antes;
 *   - Configurações → Saúde: CPU, memória, disco, a última cópia do banco e cada processo;
 *   - Conexões: a chave da Ultravox (só a API a abre, ADR-052) e o token da Apify (só os agentes) entram pela tela e "Testar conexão" responde;
 *   - as telas são acessíveis e o console ficou limpo.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  o updater não tem credencial; a API só abre a chave da Ultravox;   INV-002  o updater só age com a ordem do dono no Ledger;
 *   INV-008  nenhum segredo de convite ou de chave no Ledger;   INV-009  convite, aparelho, pedido e resultado no Ledger;
 *   INV-011  a versão que falha a saúde não fica no ar.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode, inviteLink } from '../stack/cli';
import { ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { FAKE_UPDATER_CURRENT, UPDATER_CONTROL } from '../stack/env';
import {
  addVirtualAuthenticator,
  expectAccessible,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const BAD = '2026.10.29.2';
const GOOD = '2026.10.29.3';
/** O atualizador falso lê a máquina a cada 2 s e cada etapa leva ~0,4 s. */
const UPDATE_BUDGET_MS = 60_000;
const TEST_BUDGET_MS = 30_000;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];

const control = (value: object): void => writeFileSync(UPDATER_CONTROL, JSON.stringify(value));

async function shot(testId: string, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.getByTestId(testId).screenshot({ path: join(dir, name) });
}

/** A tela relê a cada minuto fora de uma atualização: o teste recarrega até ver o que o atualizador leu. */
async function untilShown(testId: string, text: string): Promise<void> {
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId(testId)).toHaveText(text, { timeout: 2_000 });
  }).toPass({ timeout: UPDATE_BUDGET_MS });
}

test.beforeAll(async ({ browser }) => {
  control({});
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
});

test.afterAll(async () => {
  control({});
  await context.close();
});

test('convite de primeiro acesso: o link registra a passkey de um celular novo, abre a sessão e não vale de novo', async ({
  browser,
}) => {
  const head = await ledgerHead();
  const link = await inviteLink();
  const url = new URL(link);
  expect(url.pathname).toBe('/convite');
  const secret = url.hash.slice(1);
  expect(secret).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){5}$/);

  const phone = await browser.newContext({ ...devices['Pixel 7'], reducedMotion: 'reduce' });
  const tab = await phone.newPage();
  await addVirtualAuthenticator(phone, tab);
  await tab.goto(`${url.pathname}${url.hash}`);
  await expect(tab.getByRole('heading', { name: 'Criar a passkey deste aparelho' })).toBeVisible();
  await expectAccessible(tab, '/convite');
  await tab.getByTestId('invite-register').click();
  await expect(tab.getByTestId('invite-done')).toContainText('Pronto');
  expect(new URL(tab.url()).hash).toBe(''); // usado: o segredo sai da barra de endereço
  await tab.goto('/');
  await expect(tab.getByTestId('status-strip')).toBeVisible();
  await phone.close();

  // Uso único: o mesmo link, noutro aparelho, não registra nada.
  const other = await browser.newContext({ reducedMotion: 'reduce' });
  const again = await other.newPage();
  await addVirtualAuthenticator(other, again);
  await again.goto(`${url.pathname}${url.hash}`);
  await again.getByTestId('invite-register').click();
  await expect(again.getByTestId('invite-error')).toContainText('inválido, vencido ou já usado');
  await other.close();

  const issued = await ledgerSince(head, 'auth.invite_issued');
  expect(issued).toHaveLength(1);
  expect(issued[0]).toMatchObject({
    actor: 'system',
    subjectType: 'access_invite',
    payload: { kind: 'invite', via: 'cli' },
  });
  const registered = await ledgerSince(head, 'auth.passkey_registered');
  expect(registered).toHaveLength(1);
  expect(registered[0]).toMatchObject({
    actor: 'operator',
    payload: { via: 'invite', inviteId: issued[0]?.subjectId },
  });
  expect(JSON.stringify(await ledgerSince(head))).not.toContain(secret.replace(/-/g, ''));
});

test('Atualizar para uma versão que não fica saudável: volta sozinho para a anterior', async () => {
  const head = await ledgerHead();
  control({ available: BAD, unhealthy: [BAD] });
  await page.goto('/settings');
  await untilShown('version-available', BAD);
  await expect(page.getByTestId('version-current')).toHaveText(FAKE_UPDATER_CURRENT);

  await page.getByTestId('update-start').click(); // pede a passkey recente (o autenticador virtual a dá)
  await expect(page.getByTestId('update-progress')).toBeVisible();
  await expect(page.getByTestId('update-result')).toHaveText('Voltou para a anterior', {
    timeout: UPDATE_BUDGET_MS,
  });
  await expect(page.getByTestId('update-message')).toContainText(
    `segue na versão ${FAKE_UPDATER_CURRENT}`,
  );
  await expect(page.getByTestId('version-current')).toHaveText(FAKE_UPDATER_CURRENT);
  await shot('update-panel', 'atualizar.png');

  const requested = await ledgerSince(head, 'system.update_requested');
  expect(requested).toHaveLength(1);
  expect(requested[0]).toMatchObject({
    actor: 'operator',
    payload: { fromVersion: FAKE_UPDATER_CURRENT, targetVersion: BAD },
  });
  const rolled = await ledgerSince(head, 'system.update_rolled_back');
  expect(rolled).toHaveLength(1);
  expect(rolled[0]).toMatchObject({
    actor: 'system',
    subjectId: requested[0]?.subjectId,
    payload: { failedPhase: 'health', restored: true, targetVersion: BAD },
  });
  expect(await ledgerSince(head, 'system.updated')).toHaveLength(0);
});

test('Atualizar para uma versão boa: fica no ar, com a cópia do banco feita antes', async () => {
  const head = await ledgerHead();
  control({ available: GOOD, unhealthy: [BAD] });
  await untilShown('version-available', GOOD);
  await page.getByTestId('update-start').click();
  await expect(page.getByTestId('update-result')).toHaveText('Atualizado', {
    timeout: UPDATE_BUDGET_MS,
  });
  await untilShown('version-current', GOOD);
  await expect(page.getByTestId('update-none')).toContainText('versão mais nova');

  const updated = await ledgerSince(head, 'system.updated');
  expect(updated).toHaveLength(1);
  expect(updated[0]).toMatchObject({
    actor: 'system',
    payload: { fromVersion: FAKE_UPDATER_CURRENT, toVersion: GOOD },
  });
  const rows = await withAdminDb(
    async (db) =>
      (
        await db.query<{ status: string; backup_ref: string | null }>(
          'SELECT status, backup_ref FROM system_update_requests ORDER BY requested_at',
        )
      ).rows,
  );
  expect(rows.map((r) => r.status)).toEqual(['rolled_back', 'updated']);
  expect(rows[1]?.backup_ref).toMatch(new RegExp(`antes-de-${GOOD.replace(/\./g, '\\.')}\\.dump$`));
});

test('Saúde: CPU, memória, disco, a última cópia do banco e cada processo', async () => {
  const health = page.getByTestId('health-panel');
  await expect(health.getByTestId('health-cpu')).toContainText('%');
  await expect(health.getByTestId('health-memory')).toContainText(' de ');
  await expect(health.getByTestId('health-disk')).toContainText(' de ');
  await expect(health.getByTestId('health-backup')).toContainText('Última cópia do banco');
  await expect(health.getByTestId('health-processes')).toContainText('alfred-api · saudável');
  await shot('health-panel', 'saude.png');
  await expectAccessible(page, '/settings (Atualizar e Saúde)');
});

test('Conexões: a chave da Ultravox e o token da Apify entram pela tela e "Testar conexão" responde', async () => {
  const head = await ledgerHead();
  await page.goto('/conexoes');
  const fields = [
    { id: 'ultravox.api_key', value: `uv_${randomBytes(18).toString('hex')}`, says: 'A Ultravox' },
    {
      id: 'apify.token_read',
      value: `apify_api_${randomBytes(18).toString('hex')}`,
      says: 'A Apify',
    },
  ];
  for (const field of fields) {
    await page.getByTestId(`input-${field.id}`).fill(field.value);
    await page.getByTestId(`save-${field.id}`).click(); // passkey recente
    await expect(page.getByTestId(`saved-${field.id}`)).toHaveText('Conectado: versão 1.');
    await page.getByTestId(`test-run-${field.id}`).click();
    await expect(page.getByTestId(`test-${field.id}`)).toContainText('deu certo', {
      timeout: TEST_BUDGET_MS,
    });
    await expect(page.getByTestId(`test-${field.id}`)).toContainText(field.says);
  }
  const tested = await ledgerSince(head, 'credential.tested');
  expect(tested.map((e) => [e.subjectId, e.actor])).toEqual([
    ['ultravox.api_key', 'system'],
    ['apify.token_read', 'agent:A2'],
  ]);
  const everything = JSON.stringify(await ledgerSince(head));
  for (const field of fields) expect(everything).not.toContain(field.value);
  // A API abriu só a dela: a linha da Ultravox é endereçada à API; a da Apify, aos agentes.
  const readers = await withAdminDb(
    async (db) =>
      (
        await db.query<{ service: string; reader: string }>(
          `SELECT service, reader FROM credential_versions WHERE service IN ('ultravox', 'apify') ORDER BY service`,
        )
      ).rows,
  );
  expect(readers).toEqual([
    { service: 'apify', reader: 'agents' },
    { service: 'ultravox', reader: 'api' },
  ]);
});

test('o console ficou limpo', () => {
  expect(problems).toEqual([]);
});
