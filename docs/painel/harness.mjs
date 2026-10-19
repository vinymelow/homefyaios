// Bancada do Painel Homefy: abre a página inteira num Chromium com um `window.claude` de mentira (banco em memória, usuário e
// downloads) no lugar do runtime do Artifact, com o relógio parado. Usada pelo test-panel.mjs e pelas capturas de tela.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../../e2e/package.json'));
const { chromium } = require('@playwright/test');

export const NOW = '2026-10-19T15:00:00Z'; // 09:00 em Denver, 16:00 em Lisboa
export const HTML = readFileSync(path.join(here, 'painel.html'), 'utf8');
const wrap = (body) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0">${body}</body></html>`;

// Banco de mentira: caminhos "colecao/id" → objeto. Dispara os ouvintes da coleção a cada escrita, como o real.
const STUB = (seed, opts) => `
  window.__db = new Map(Object.entries(${JSON.stringify(seed)}));
  window.__writes = [];
  window.__downloads = [];
  window.__fail = null;
  const listeners = {};
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const docsOf = (col) => [...window.__db.entries()].filter(([p]) => { const a = p.split('/'); return a.length === 2 && a[0] === col; }).map(([p, data]) => ({ id: p.split('/')[1], exists: true, data: () => data, metadata: {} }));
  const snap = (l) => {
    let docs = docsOf(l.col);
    if (l.order) docs.sort((a, b) => { const x = a.data()[l.order.field], y = b.data()[l.order.field]; return (x < y ? -1 : x > y ? 1 : 0) * (l.order.dir === 'desc' ? -1 : 1); });
    if (l.limit) docs = docs.slice(0, l.limit);
    return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: {} };
  };
  const fire = (col) => (listeners[col] || []).forEach((l) => l.cb(snap(l)));
  const query = (col, order, limit) => ({
    orderBy: (field, dir) => query(col, { field, dir }, limit),
    limit: (n) => query(col, order, n),
    onSnapshot(next) { const l = { col, order, limit, cb: next }; (listeners[col] = listeners[col] || []).push(l); setTimeout(() => next(snap(l)), 20); return () => {}; },
  });
  const write = async (kind, p, data) => {
    if (window.__fail) { const e = new Error('falha de teste'); e.code = window.__fail; throw e; }
    window.__writes.push([kind, p, data === undefined ? undefined : clone(data)]);
    if (kind === 'set') window.__db.set(p, clone(data));
    if (kind === 'update') { if (!window.__db.has(p)) { const e = new Error('nao existe'); e.code = 'invalid_argument'; throw e; } window.__db.set(p, { ...window.__db.get(p), ...clone(data) }); }
    if (kind === 'delete') window.__db.delete(p);
    fire(p.split('/')[0]);
  };
  window.claude = {
    use: async (name) => {
      if (name === 'db') return {
        collection: (col) => query(col, null, null),
        doc: (p) => ({ set: (d) => write('set', p, d), update: (d) => write('update', p, d), delete: () => write('delete', p), get: async () => ({ exists: window.__db.has(p), data: () => window.__db.get(p) }) }),
      };
      if (name === 'user') return { isOwner: async () => window.__owner !== false, id: async () => 'u_test' };
      if (name === 'downloads') return window.__noDownloads ? null : { save: async (r) => { window.__downloads.push(r); return { status: 'saved' }; } };
      return null;
    },
  };
  window.__owner = ${opts.owner !== false};
  window.__noDownloads = ${opts.noDownloads === true};
`;

export async function launch() {
  return chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }).catch(() => chromium.launch());
}

export async function openPanel(browser, { width = 1280, height = 900, scheme = 'light', owner = true, stub = true, seed = {}, hash = '', noDownloads = false, touch = false, errors = [] } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, reducedMotion: 'reduce', ...(touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text());
  });
  await page.clock.setFixedTime(NOW);
  if (stub) await page.addInitScript(STUB(seed, { owner, noDownloads }));
  // O visualizador de verdade serve a página numa origem própria; aqui uma URL de mentira, com as fontes do Google abortadas.
  await page.route('**/*', (route) => (route.request().url().startsWith('https://painel.test/') ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: wrap(HTML) }) : route.abort()));
  await page.goto('https://painel.test/' + (hash ? '#' + hash : ''), { waitUntil: 'domcontentloaded' });
  return { ctx, page };
}

// O que o dono tinha respondido no começo (nove decisões, as outras dez pendentes): o estado de partida dos testes de fluxo (D-04 é a primeira pendente).
export const EARLY_DECISIONS = {
  'decisions/D-01': { status: 'adjust', note: 'nao entendi, explique como se fosse para uma crianca de 5 anos.', title: 'x', decidedAt: '2026-10-19T21:56:55.978Z' },
  'decisions/D-02': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T21:56:21.614Z' },
  'decisions/D-03': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:17:14.707Z' },
  'decisions/D-05': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:18:13.340Z' },
  'decisions/D-06': { status: 'rejected', note: '', title: 'x', decidedAt: '2026-10-19T22:19:05.870Z' },
  'decisions/D-08': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:19:56.562Z' },
  'decisions/D-09': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:20:02.779Z' },
  'decisions/D-10': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:20:36.344Z' },
  'decisions/D-11': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:22:03.446Z' },
};

// O que o dono respondeu no painel de verdade até 22:30 UTC de 19/10/2026 (as 17 decisões de projeto; só D-18 e D-19 ficam pendentes). As notas são as dele,
// menos o nome do empregador, que o repositório não precisa guardar.
export const OWNER_DECISIONS = {
  'decisions/D-01': { status: 'adjust', note: 'nao entendi, explique como se fosse para uma crianca de 5 anos.', title: 'x', decidedAt: '2026-10-19T21:56:55.978Z' },
  'decisions/D-02': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T21:56:21.614Z' },
  'decisions/D-03': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:17:14.707Z' },
  'decisions/D-04': { status: 'adjust', note: 'nao entendi', title: 'x', decidedAt: '2026-10-19T22:30:35.450Z' },
  'decisions/D-05': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:18:13.340Z' },
  'decisions/D-06': { status: 'rejected', note: '', title: 'x', decidedAt: '2026-10-19T22:19:05.870Z' },
  'decisions/D-07': { status: 'adjust', note: 'nao entendi', title: 'x', decidedAt: '2026-10-19T22:30:22.741Z' },
  'decisions/D-08': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:19:56.562Z' },
  'decisions/D-09': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:20:02.779Z' },
  'decisions/D-10': { status: 'approved', note: 'Sim mas acho que apos selecionar produto podemos ter uma etapa de research de competidores do produto tanto atraves do winning hunter como atraves do google quando pesquisamos palavras chave do produto ou nome de algumas formas. e assim segue..', title: 'x', decidedAt: '2026-10-19T22:29:29.035Z' },
  'decisions/D-11': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:22:03.446Z' },
  'decisions/D-12': { status: 'adjust', note: 'Trabalho das 9 as 18 horas em Portugal, por isso tenho mais tempo livre para tomar acoes depois das 18.', title: 'x', decidedAt: '2026-10-19T22:28:03.554Z' },
  'decisions/D-13': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:24:39.826Z' },
  'decisions/D-14': { status: 'rejected', note: '', title: 'x', decidedAt: '2026-10-19T22:26:13.196Z' },
  'decisions/D-15': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:26:34.704Z' },
  'decisions/D-16': { status: 'approved', note: '', title: 'x', decidedAt: '2026-10-19T22:26:50.008Z' },
  'decisions/D-17': { status: 'adjust', note: 'nao sei do que esta falando.', title: 'x', decidedAt: '2026-10-19T22:27:53.315Z' },
};

export function shots(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}
