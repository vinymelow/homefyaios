/**
 * Marco M7, cofre de credenciais, de ponta a ponta (ADR-045; ROADMAP T-701 a T-708): o dono conecta, gira e revoga uma credencial pela tela
 * Conexões, com a passkey. Chromium de verdade com passkey virtual, Jarvis em build de produção, Alfred (API) e Postgres 17.
 *
 * O arquivo prova, na ordem:
 *   - a tela existe na navegação e mostra os campos do catálogo, ainda não conectados;
 *   - conectar grava UMA linha cifrada por processo leitor, e só a chave privada de cada um abre o texto (a API só consegue cifrar);
 *   - o segredo NÃO aparece em lugar nenhum fora da caixa: resposta da API, HTML, armazenamento do navegador, console, Ledger e logs;
 *   - "Testar conexão": o agendador lê o cofre e faz uma chamada só de leitura; o resultado vai à tela, ao banco e ao Ledger (T-707);
 *   - girar cria a versão 2 sem apagar a 1; revogar derruba a credencial e deixa o rastro (só-acréscimo);
 *   - o Ledger registra cada passo (conectado, girado, revogado) sem o valor.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  uma credencial de escrita tem só o executor como leitor;
 *   INV-006  revogar é uma linha nova, nada é apagado;
 *   INV-008  o segredo vai da tela ao servidor e não volta, nem para log nem para o Ledger;
 *   INV-009  cada passo está no Ledger;
 *   INV-023  o JavaScript da primeira carga da tela cabe em 250 KB (gzip).
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CREDENTIAL_SLOTS, findCredentialSlot } from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { openSecret } from '../../apps/alfred/src/security/vault';
import { bootstrapCode } from '../stack/cli';
import {
  credentialRevocations,
  credentialRows,
  ledgerHead,
  ledgerSince,
  withAdminDb,
} from '../stack/db';
import { VAULT_PRIVATE_KEY, type VaultReader } from '../stack/env';
import { RUN_DIR } from '../stack/processes';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** Do pedido ao resultado: a fila do agendador e a chamada à Shopify falsa. */
const TEST_BUDGET_MS = 30_000;

const READ = { service: 'shopify', field: 'token_read' } as const;
const WRITE = { service: 'meta', field: 'token_write' } as const;
const idOf = (slot: { service: string; field: string }): string => `${slot.service}.${slot.field}`;

/** Segredos sorteados a cada execução: nada fixo no repositório (INV-008). */
const secretOne = `e2e-${randomBytes(18).toString('base64url')}`;
const secretTwo = `e2e-${randomBytes(18).toString('base64url')}`;
const secretWrite = `e2e-${randomBytes(18).toString('base64url')}`;
const ALL_SECRETS = [secretOne, secretTwo, secretWrite];

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
/** Tudo o que a rede devolveu ao navegador nas rotas do cofre. */
const credentialResponses: string[] = [];
let ledgerBefore = 0;

const sealedOpen =
  (reader: VaultReader, slot: { service: string; field: string }) =>
  async (row: Awaited<ReturnType<typeof credentialRows>>[number]): Promise<string> =>
    openSecret({
      privateKey: VAULT_PRIVATE_KEY(reader),
      slot: { service: slot.service, field: slot.field, version: row.version },
      sealed: {
        keyId: row.keyId,
        ephemeralPub: row.ephemeralPub,
        nonce: row.nonce,
        ciphertext: row.ciphertext,
      },
    });

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    problems.push(`console.${m.type()}: ${m.text()}`);
  });
  page.on('response', (response) => {
    if (!new URL(response.url()).pathname.startsWith('/api/credentials')) return;
    void response
      .text()
      .then((body) => credentialResponses.push(`${response.request().method()} ${body}`))
      .catch(() => undefined);
  });
  await registerNewDevice(context, page, bootstrapCode);
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await context.close();
});

test('a tela Conexões está na navegação e lista os campos do catálogo, ainda sem credencial', async () => {
  await page.goto('/conexoes');
  await expect(page.getByRole('heading', { name: 'Conexões', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Conexões' }).first()).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByTestId('vault-off')).toHaveCount(0);
  for (const slot of CREDENTIAL_SLOTS) {
    await expect(page.getByTestId(`field-${idOf(slot)}`)).toBeVisible();
    await expect(page.getByTestId(`status-${idOf(slot)}`)).toHaveText('não conectado');
  }
  // O campo só aceita uma chave de verdade: curta demais não habilita o botão.
  await page.getByTestId(`input-${idOf(READ)}`).fill('curta');
  await expect(page.getByTestId(`save-${idOf(READ)}`)).toBeDisabled();
  await page.getByTestId(`input-${idOf(READ)}`).fill('');
});

test('conectar com a passkey grava uma linha cifrada por leitor, e só a chave privada de cada um abre', async () => {
  await page.goto('/conexoes');
  await page.getByTestId(`input-${idOf(READ)}`).fill(secretOne);
  await page.getByTestId(`save-${idOf(READ)}`).click();
  await expect(page.getByTestId(`saved-${idOf(READ)}`)).toHaveText('Conectado: versão 1.');
  // O campo foi apagado assim que o pedido saiu: o valor não fica na tela.
  await expect(page.getByTestId(`input-${idOf(READ)}`)).toHaveValue('');
  await expect(page.getByTestId(`status-${idOf(READ)}`)).toContainText('conectado · versão 1');
  await expect(page.getByTestId(`status-${idOf(READ)}`)).toContainText(secretOne.slice(-4));

  const slot = findCredentialSlot(READ.service, READ.field);
  expect(slot?.readers).toEqual(['scheduler', 'executor']);
  const rows = await credentialRows(READ.service, READ.field);
  expect(rows.map((r) => [r.reader, r.version, r.isWrite]).sort()).toEqual([
    ['executor', 1, false],
    ['scheduler', 1, false],
  ]);
  for (const row of rows) {
    // Cada linha abre só com a chave privada do destinatário, e o texto cifrado não tem o segredo à vista.
    expect(await sealedOpen(row.reader as VaultReader, READ)(row)).toBe(secretOne);
    expect(row.ciphertext.includes(Buffer.from(secretOne))).toBe(false);
    expect(row.last4).toBe(secretOne.slice(-4));
  }
  // A chave privada de OUTRO leitor não abre a linha: a caixa é selada para um processo só.
  const executorRow = rows.find((r) => r.reader === 'executor');
  await expect(
    sealedOpen('scheduler', READ)(executorRow as NonNullable<typeof executorRow>),
  ).rejects.toThrow('não foi possível abrir a credencial');
});

test('uma credencial de escrita só tem o executor como leitor (INV-001), e a tela avisa que ela é de escrita', async () => {
  await page.goto('/conexoes');
  await expect(page.getByTestId(`field-${idOf(WRITE)}`)).toContainText('escrita');
  await page.getByTestId(`input-${idOf(WRITE)}`).fill(secretWrite);
  await page.getByTestId(`save-${idOf(WRITE)}`).click();
  await expect(page.getByTestId(`saved-${idOf(WRITE)}`)).toHaveText('Conectado: versão 1.');
  const rows = await credentialRows(WRITE.service, WRITE.field);
  expect(rows.map((r) => [r.reader, r.isWrite])).toEqual([['executor', true]]);
  expect(await sealedOpen('executor', WRITE)(rows[0] as (typeof rows)[number])).toBe(secretWrite);
});

test('"Testar conexão": só aparece onde há teste; o agendador lê o cofre, faz a chamada de leitura e o resultado vai à tela, ao banco e ao Ledger', async () => {
  await page.goto('/conexoes');
  // Sem teste no catálogo ou sem credencial conectada, não há botão.
  await expect(page.getByTestId(`test-run-${idOf(WRITE)}`)).toHaveCount(0);
  await expect(page.getByTestId('test-run-meta.token_read')).toHaveCount(0);
  await expect(page.getByTestId('test-run-kling.api_key')).toHaveCount(0);

  await page.getByTestId(`test-run-${idOf(READ)}`).click();
  await expect(page.getByTestId(`test-requested-${idOf(READ)}`)).toBeVisible();
  // O resultado chega pelo agendador (a fila é consumida a cada ~0,5 s) e a tela se renova pelo evento `credential.tested`.
  await expect(page.getByTestId(`test-${idOf(READ)}`)).toContainText('deu certo', {
    timeout: TEST_BUDGET_MS,
  });
  await expect(page.getByTestId(`test-${idOf(READ)}`)).toContainText(
    'Conectada: homefy-fixture.myshopify.com, escopos de leitura conferidos.',
  );
  const stored = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ version: number; ok: boolean }>(
      'SELECT version, ok FROM credential_tests WHERE service = $1 AND field = $2',
      [READ.service, READ.field],
    );
    return rows;
  });
  expect(stored).toEqual([{ version: 1, ok: true }]);
  const tested = await ledgerSince(ledgerBefore, 'credential.tested');
  expect(tested).toHaveLength(1);
  expect(tested[0]).toMatchObject({ actor: 'system', subjectId: idOf(READ) });
  expect(tested[0]?.payload).toMatchObject({ version: 1, ok: true });
});

test('girar cria a versão 2 sem apagar a 1; revogar derruba a credencial e deixa o rastro', async () => {
  await page.goto('/conexoes');
  await page.getByTestId(`input-${idOf(READ)}`).fill(secretTwo);
  await page.getByTestId(`save-${idOf(READ)}`).click();
  await expect(page.getByTestId(`saved-${idOf(READ)}`)).toHaveText('Chave girada: versão 2.');
  await expect(page.getByTestId(`status-${idOf(READ)}`)).toContainText('conectado · versão 2');
  const rotated = await credentialRows(READ.service, READ.field);
  expect(rotated.map((r) => [r.reader, r.version]).sort()).toEqual([
    ['executor', 1],
    ['executor', 2],
    ['scheduler', 1],
    ['scheduler', 2],
  ]);
  const v2 = rotated.find((r) => r.reader === 'scheduler' && r.version === 2);
  expect(await sealedOpen('scheduler', READ)(v2 as NonNullable<typeof v2>)).toBe(secretTwo);

  await page.getByTestId(`revoke-${idOf(READ)}`).click();
  await page.getByTestId(`revoke-yes-${idOf(READ)}`).click();
  await expect(page.getByTestId(`status-${idOf(READ)}`)).toHaveText('revogado');
  expect(await credentialRevocations(READ.service, READ.field)).toBe(1);
  // Revogar não apaga nada (INV-006): as quatro linhas continuam no banco.
  expect(await credentialRows(READ.service, READ.field)).toHaveLength(4);
  // A credencial de escrita ficou como estava.
  await expect(page.getByTestId(`status-${idOf(WRITE)}`)).toContainText('conectado · versão 1');
  // Revoga a de escrita também: o teste não deixa credencial vigente para os outros arquivos.
  await page.getByTestId(`revoke-${idOf(WRITE)}`).click();
  await page.getByTestId(`revoke-yes-${idOf(WRITE)}`).click();
  await expect(page.getByTestId(`status-${idOf(WRITE)}`)).toHaveText('revogado');
});

test('o Ledger registra cada passo, como o dono, sem o valor (INV-009, INV-008)', async () => {
  const events = await ledgerSince(ledgerBefore);
  const credentialEvents = events.filter((e) => e.type.startsWith('credential.'));
  const summary = credentialEvents.map((e) => [e.type, e.subjectId]);
  expect(summary).toEqual([
    ['credential.connected', idOf(READ)],
    ['credential.connected', idOf(WRITE)],
    ['credential.tested', idOf(READ)],
    ['credential.rotated', idOf(READ)],
    ['credential.revoked', idOf(READ)],
    ['credential.revoked', idOf(WRITE)],
  ]);
  // O dono conecta, gira e revoga; o teste é do processo dono da credencial (`system`).
  expect(
    credentialEvents.filter((e) => e.type !== 'credential.tested').map((e) => e.actor),
  ).toEqual(['operator', 'operator', 'operator', 'operator', 'operator']);
  expect(credentialEvents.find((e) => e.type === 'credential.tested')?.actor).toBe('system');
  expect(credentialEvents.every((e) => e.subjectType === 'credential')).toBe(true);
  const ledgerText = JSON.stringify(events);
  for (const secret of ALL_SECRETS) expect(ledgerText).not.toContain(secret);
});

test('o segredo não aparece na rede, no HTML, no armazenamento, no console nem nos logs (INV-008)', async () => {
  await page.goto('/conexoes');
  await expect(page.getByTestId(`status-${idOf(READ)}`)).toHaveText('revogado');
  const html = await page.content();
  const storage = await page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie]),
  );
  const consoleText = problems.join('\n');
  const networkText = credentialResponses.join('\n');
  // A rede devolveu respostas do cofre (listas, gravações, revogações) e nenhuma leva o valor.
  expect(credentialResponses.length).toBeGreaterThan(4);
  for (const secret of ALL_SECRETS) {
    expect(html).not.toContain(secret);
    expect(storage).not.toContain(secret);
    expect(consoleText).not.toContain(secret);
    expect(networkText).not.toContain(secret);
  }
  // Os logs dos processos desta execução (a pilha nativa os grava em .run/; no Compose só existe o do desligamento).
  for (const name of readdirSync(RUN_DIR).filter((f) => f.endsWith('.log'))) {
    const text = readFileSync(join(RUN_DIR, name), 'utf8');
    for (const secret of ALL_SECRETS) expect(text, `log ${name}`).not.toContain(secret);
  }
});

test('a tela é acessível nos dois temas, cabe no orçamento de JavaScript e o console ficou limpo', async () => {
  await page.goto('/conexoes');
  await expect(page.getByTestId(`field-${idOf(READ)}`)).toBeVisible();
  await expectAccessible(page, 'Conexões');
  const bytes = await firstLoadScriptBytes(context, '/conexoes', async (p) => {
    await expect(p.getByTestId(`field-${idOf(READ)}`)).toBeVisible();
  });
  expect(bytes, `JS da primeira carga: ${bytes} bytes`).toBeLessThanOrEqual(
    FIRST_LOAD_BUDGET_BYTES,
  );
  const real = problems.filter(
    (p) =>
      !p.startsWith('console.log') &&
      !p.startsWith('console.info') &&
      !p.startsWith('console.debug') &&
      !p.includes('Failed to load resource') &&
      !isSandboxedFrameNoise(p.replace(/^console\.[a-z]+: /, '')),
  );
  expect(real).toEqual([]);
});
