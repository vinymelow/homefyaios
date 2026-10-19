// Teste local do painel: página inteira num Chromium, com um `window.claude` de mentira (banco em memória) no lugar do real.
// Uma passada: renderização nas quatro abas, o fluxo das decisões, o leitor sem poder de gravar e a cópia sem banco.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(fileURLToPath(new URL('../../e2e/package.json', import.meta.url)));
const { chromium } = require('@playwright/test');
const [, , file, outDir] = process.argv;
mkdirSync(outDir, { recursive: true });
const html = readFileSync(file, 'utf8');
const wrap = (body) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0">${body}</body></html>`;

const STUB = `
  window.__db = new Map();
  window.__writes = [];
  const listeners = [];
  const docs = () => [...window.__db.entries()].filter(([p]) => p.startsWith('decisions/'))
    .map(([p, data]) => ({ id: p.split('/')[1], exists: true, data: () => data }));
  const fire = () => listeners.forEach((f) => f());
  window.claude = {
    use: async (name) => {
      if (name === 'db') return {
        collection: () => ({ onSnapshot(next) { const cb = () => next({ docs: docs(), size: docs().length, empty: docs().length === 0 }); listeners.push(cb); setTimeout(cb, 40); return () => {}; } }),
        doc: (path) => ({
          set: async (data) => { window.__writes.push(['set', path, data]); window.__db.set(path, data); fire(); },
          delete: async () => { window.__writes.push(['delete', path]); window.__db.delete(path); fire(); },
        }),
      };
      if (name === 'user') return { isOwner: async () => window.__owner !== false };
      return null;
    },
  };
`;

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }).catch(async () => chromium.launch());
const errors = [];

async function open({ width = 1100, height = 900, scheme = 'dark', owner = true, stub = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  if (stub) await page.addInitScript(`window.__owner = ${owner};` + STUB);
  // `addInitScript` só roda numa navegação de verdade: serve a página numa URL de mentira e aborta o resto (as fontes do Google).
  await page.route('**/*', (route) =>
    route.request().url() === 'https://painel.test/'
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: wrap(html) })
      : route.abort(),
  );
  await page.goto('https://painel.test/', { waitUntil: 'domcontentloaded' });
  return { ctx, page };
}

// 1) Dono, tela larga, tema escuro.
{
  const { ctx, page } = await open();
  await page.waitForFunction(() => !document.querySelector('#sum-detail').textContent.includes('Carregando'));
  assert.equal(await page.locator('#decisions .decision').count(), 17);
  assert.equal((await page.locator('#tab-count').textContent()).trim(), '17');
  assert.equal((await page.locator('#sum-text').textContent()).trim(), '0 de 17 decididas');
  await page.screenshot({ path: `${outDir}/decisoes-desktop-dark.png`, clip: { x: 0, y: 0, width: 1100, height: 1500 }, fullPage: true });

  // Aprovar D-01.
  await page.locator('#dec-D-01 .btn[data-status="approved"]').click();
  await page.waitForFunction(() => document.querySelector('#dec-D-01 [data-role="state"]').textContent === 'Aprovada');
  assert.equal((await page.locator('#sum-text').textContent()).trim(), '1 de 17 decididas');
  assert.equal(await page.locator('#dec-D-01 .btn[data-status="approved"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => window.__writes[0].slice(0, 2)), ['set', 'decisions/D-01']);

  // Ajustar sem nota: recusa e não grava.
  await page.locator('#dec-D-02 .btn[data-status="adjust"]').click();
  assert.match(await page.locator('#dec-D-02 [data-role="help"]').textContent(), /Escreva na nota/);
  assert.equal(await page.evaluate(() => window.__writes.length), 1);
  // Ajustar com nota: grava com a nota.
  await page.locator('#note-D-02').fill('Vale (1) e (2); o conector só depois do VPS.');
  await page.locator('#dec-D-02 .btn[data-status="adjust"]').click();
  await page.waitForFunction(() => document.querySelector('#dec-D-02 [data-role="state"]').textContent === 'Ajustar');
  const saved = await page.evaluate(() => window.__db.get('decisions/D-02'));
  assert.equal(saved.status, 'adjust');
  assert.equal(saved.note, 'Vale (1) e (2); o conector só depois do VPS.');
  assert.equal(saved.title, 'Jarvis no VPS, este painel com poder de decisão e a conversa aqui');
  assert.match(await page.locator('#dec-D-02 [data-role="saved-text"]').textContent(), /Decidida em .*Nota: Vale/);

  // Filtro "Pendentes" esconde as decididas.
  await page.locator('#filters .fchip[data-filter="pending"]').click();
  assert.equal(await page.locator('#decisions .decision:not([hidden])').count(), 15);
  await page.locator('#filters .fchip[data-filter="all"]').click();

  // Voltar a pendente.
  await page.locator('#dec-D-01 [data-role="undo"]').click();
  await page.waitForFunction(() => document.querySelector('#dec-D-01 [data-role="state"]').textContent === 'Pendente');
  assert.equal((await page.locator('#sum-text').textContent()).trim(), '1 de 17 decididas');

  // Uma nota digitada e abandonada não vaza para outra decisão: a nota é do cartão.
  await page.locator('#note-D-03').fill('só uma conversa');
  await page.locator('#dec-D-04 .btn[data-status="approved"]').click();
  await page.waitForFunction(() => document.querySelector('#dec-D-04 [data-role="state"]').textContent === 'Aprovada');
  assert.equal((await page.evaluate(() => window.__db.get('decisions/D-04'))).note, '');

  // Agentes.
  await page.locator('#tab-btn-agentes').click();
  assert.equal(await page.locator('#comps .comp').count(), 41);
  await page.locator('#cfilters .fchip[data-cfilter="missing"]').click();
  assert.equal(await page.locator('#comps .comp:not([hidden])').count(), 12);
  await page.locator('#cfilters .fchip[data-cfilter="all"]').click();
  await page.screenshot({ path: `${outDir}/agentes-desktop-dark.png`, fullPage: true });
  // O chip da decisão leva ao cartão.
  await page.locator('#comps .goto', { hasText: 'D-04' }).first().click();
  assert.equal(await page.locator('#tab-decisoes').isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'dec-h-D-04');

  await page.locator('#tab-btn-estado').click();
  await page.screenshot({ path: `${outDir}/estado-desktop-dark.png`, fullPage: true });
  await page.locator('#tab-btn-uso').click();
  await page.screenshot({ path: `${outDir}/uso-desktop-dark.png`, fullPage: true });

  // Teclado nas abas.
  await page.locator('#tab-btn-decisoes').click();
  await page.locator('#tab-btn-decisoes').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#tab-btn-agentes').getAttribute('aria-selected'), 'true');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, 'rolagem horizontal no desktop');
  await ctx.close();
}

// 2) Celular, escuro e claro: sem rolagem horizontal.
for (const scheme of ['dark', 'light']) {
  const { ctx, page } = await open({ width: 400, height: 800, scheme });
  await page.waitForFunction(() => !document.querySelector('#sum-detail').textContent.includes('Carregando'));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, `rolagem horizontal no celular (${scheme})`);
  await page.screenshot({ path: `${outDir}/decisoes-phone-${scheme}.png`, clip: { x: 0, y: 0, width: 400, height: 1700 }, fullPage: true });
  await page.locator('#tab-btn-agentes').click();
  const overflowAgents = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflowAgents, 0, `rolagem horizontal no celular, agentes (${scheme})`);
  if (scheme === 'dark') await page.screenshot({ path: `${outDir}/agentes-phone-dark.png`, clip: { x: 0, y: 0, width: 400, height: 1500 }, fullPage: true });
  await ctx.close();
}

// 3) Tema claro, tela larga.
{
  const { ctx, page } = await open({ scheme: 'light' });
  await page.waitForFunction(() => !document.querySelector('#sum-detail').textContent.includes('Carregando'));
  await page.screenshot({ path: `${outDir}/decisoes-desktop-light.png`, clip: { x: 0, y: 0, width: 1100, height: 1500 }, fullPage: true });
  await ctx.close();
}

// 4) Leitor (não é o dono): vê, não decide.
{
  const { ctx, page } = await open({ owner: false });
  await page.waitForFunction(() => !document.querySelector('#sum-detail').textContent.includes('Carregando'));
  await page.waitForFunction(() => !document.querySelector('#notice').hidden);
  assert.match(await page.locator('#notice').textContent(), /leitor/);
  assert.equal(await page.locator('#dec-D-01 .btns').isVisible(), false);
  await ctx.close();
}

// 5) Cópia sem `window.claude`: avisa e não quebra.
{
  const { ctx, page } = await open({ stub: false });
  await page.waitForFunction(() => !document.querySelector('#notice').hidden);
  assert.match(await page.locator('#notice').textContent(), /não está ligada ao banco/);
  assert.equal(await page.locator('#decisions .decision').count(), 17);
  await ctx.close();
}

await browser.close();
assert.deepEqual(errors, [], 'erros no console: ' + errors.join(' | '));
console.log('painel ok: 17 decisões, 41 componentes, fluxo do dono, leitor, sem banco, celular e tema claro sem rolagem lateral');
