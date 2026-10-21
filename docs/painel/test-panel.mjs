// Teste da página inteira do Painel Homefy num Chromium, com um runtime de mentira (banco em memória, usuário e downloads).
// Rodar: python3 docs/painel/build_page.py && node --test docs/painel/test-panel.mjs   (precisa do Chromium do Playwright)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, openPanel, EARLY_DECISIONS, OWNER_DECISIONS, OWNER_REPLIES, shots, NOW } from './harness.mjs';

const OUT = process.env.PAINEL_SHOTS || '/tmp/painel-shots';
shots(OUT);
const errors = [];
let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser.close();
  assert.deepEqual(errors, [], 'erros no console: ' + errors.join(' | '));
});

// Os testes de fluxo partem do começo (nove respondidas, D-04 a primeira pendente); os das respostas de verdade usam as 19 (com as respostas do agente em D-17 e D-18).
const N_CARDS = JSON.parse(readFileSync(new URL('./decisions.json', import.meta.url), 'utf8')).length;
const N_EARLY = Object.keys(EARLY_DECISIONS).length;
const open = (opts) => openPanel(browser, { errors, seed: EARLY_DECISIONS, ...opts });
const openAnswered = (opts) => openPanel(browser, { errors, seed: { ...OWNER_DECISIONS, ...OWNER_REPLIES }, ...opts });
const writes = (page) => page.evaluate(() => window.__writes);
const go = async (page, view) => {
  await page.evaluate((v) => { location.hash = v; }, view);
  await page.waitForSelector('#view-' + view);
};
const settle = (page, ms = 120) => page.waitForTimeout(ms);
const demoOff = async (page) => {
  await tap(page.locator('.switch'));
  await settle(page);
};
const tap = async (loc) => {
  await loc.click();
  await loc.page().evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
};
const pick = (page, title) => page.locator('.list .row', { hasText: title }).first();
const VIEWS = ['visao-geral', 'aprovacoes', 'pipeline', 'testes', 'performance', 'agentes', 'autonomia', 'estado', 'como-usar'];
const TITLES = { 'visao-geral': 'Visão geral', aprovacoes: 'Centro de aprovações', pipeline: 'Pipeline de produção', testes: 'Testes', performance: 'Performance', agentes: 'Agentes', autonomia: 'Autonomia e limites', estado: 'Estado do projeto', 'como-usar': 'Como usar' };

const realCard = (extra) => ({
  kind: 'gate', gate: 1, productId: 'p1', title: 'Cartão real de teste', simple: 'Explicação simples.', summary: 'Resumo.', numbers: [{ label: 'Nota', value: '82', compare: 'corte 70' }],
  rec: 'approved', recWhy: 'Passa de 70.', risk: 'Nenhum.', missing: [], inputs: [], evidence: [], costCents: null, version: 1, expiresAt: '2026-10-21T15:00:00Z', createdAt: '2026-10-19T10:00:00Z', createdBy: 'A1', ...extra,
});

// ---------------------------------------------------------------------------------------------------------------
test('as nove telas abrem no computador (claro) e no celular (escuro), sem rolagem lateral e sem erro', async () => {
  for (const [scheme, width] of [['light', 1360], ['dark', 400]]) {
    const { ctx, page } = await open({ scheme, width, height: 900 });
    await page.waitForSelector('#view-visao-geral');
    for (const v of VIEWS) {
      await go(page, v);
      await settle(page, 60);
      assert.equal((await page.locator('#content h2').first().textContent()).trim(), TITLES[v], v);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(overflow, 0, `rolagem lateral em ${v} (${scheme}, ${width}px)`);
      if (width === 400) {
        // No celular o cabeçalho empilha: o vazio entre o título e os botões é só o espaçamento (era de 230 px por causa de um flex-basis).
        const gap = await page.evaluate(() => {
          const ph = document.querySelector('#content .page-head');
          const actions = ph && ph.querySelector('.head-actions');
          return actions ? Math.round(actions.getBoundingClientRect().top - ph.children[0].lastElementChild.getBoundingClientRect().bottom) : 0;
        });
        assert.ok(gap <= 40, `vazio de ${gap}px entre o título e os botões em ${v}`);
      }
      if (v === 'visao-geral' || v === 'aprovacoes' || v === 'testes') await page.screenshot({ path: `${OUT}/${v}-${scheme}-${width}.png`, fullPage: true });
    }
    if (width === 400) {
      assert.equal(await page.locator('.tabbar').isVisible(), true);
      assert.equal(await page.locator('.sidebar').isVisible(), false);
      await tap(page.locator('.tabbar button', { hasText: 'Mais' }));
      assert.equal(await page.locator('#sheet.open').count(), 1);
      await tap(page.locator('#sheet-card button', { hasText: 'Autonomia e limites' }));
      assert.equal((await page.locator('#content h2').first().textContent()).trim(), 'Autonomia e limites');
    }
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(bg, scheme === 'dark' ? 'rgb(13, 16, 22)' : 'rgb(245, 246, 248)');
    await ctx.close();
  }
});

test('o link com #token abre a tela certa', async () => {
  const { ctx, page } = await open({ hash: 'testes' });
  await page.waitForSelector('#view-testes');
  assert.equal((await page.locator('#content h2').first().textContent()).trim(), 'Testes');
  await ctx.close();
});

test('as 24 decisões do projeto: 19 já respondidas (as respostas de verdade do dono), D-17 e D-18 voltaram com resposta do agente e D-20 a D-24 são novas', async () => {
  const { ctx, page } = await openAnswered();
  await demoOff(page);
  await go(page, 'aprovacoes');
  // pendentes: D-17 e D-18 (o agente respondeu depois da nota do dono) e as cinco novas
  assert.equal((await page.locator('#nav-op-list .nav-count').textContent()).trim(), '7');
  const chips = await page.locator('.filters').first().locator('.filter').allTextContents();
  assert.ok(chips[0].startsWith('Pendentes') && chips[0].includes('7'), chips[0]);
  assert.ok(chips.some((c) => c.startsWith('Decididos') && c.includes('17')), 'dezesseis aprovadas e uma rejeitada: ' + chips.join(' | '));
  assert.ok(chips.some((c) => c.startsWith('Devolvidos') && c.includes('0')), 'as duas devolvidas já têm resposta do agente: ' + chips.join(' | '));
  // o primeiro cartão pendente é o D-17 (os que o dono já decidiu não aparecem em "Pendentes")
  assert.match(await page.locator('#ap-detail .row-title').textContent(), /Decisões antigas/);
  assert.match(await page.locator('#dz-D-17').textContent(), /Devolvida com ajuste/);
  assert.match(await page.locator('#ap-detail').textContent(), /O nosso objetivo com o sistema ser proativo/);
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Decididos' }));
  assert.equal((await page.locator('.list .row-title').allTextContents()).length, 17);
  // D-14, que o dono rejeitou, mostra a rejeição; D-06 foi aprovada na segunda rodada
  await tap(pick(page, 'Pipeline separado de tema'));
  assert.match(await page.locator('#dz-D-14').textContent(), /Rejeitada/);
  await tap(pick(page, 'Fonte de TikTok'));
  assert.match(await page.locator('#dz-D-06').textContent(), /Aprovada/);
  // D-10 foi aprovada com uma nota: a nota aparece na decisão
  await tap(pick(page, 'As cinco portas'));
  assert.match(await page.locator('#dz-D-10').textContent(), /etapa de research de competidores/);
  // D-01, D-04, D-07 e D-12 voltaram na primeira rodada e foram aprovadas na segunda
  for (const [title, id] of [['O handoff entra', 'D-01'], ['A1 em dois modos', 'D-04'], ['NEEDS_DATA', 'D-07'], ['Horário silencioso', 'D-12']]) {
    await tap(pick(page, title));
    assert.match(await page.locator('#dz-' + id).textContent(), /Aprovada/, id);
  }
  await ctx.close();
});

test('as aprovações vêm em blocos de departamento, na ordem dos sete passos, com a contagem de cada um', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  const names = await page.locator('.dept .dept-name').allTextContents();
  assert.deepEqual(names, ['Produtos', 'Concorrentes', 'Páginas e loja', 'Anúncios', 'Testes e escala', 'Canais e voz', 'Plataforma e regras'], 'só aparecem os departamentos com cartão pendente, na ordem do pipeline');
  assert.deepEqual(await page.locator('.dept .dept-head .counter').allTextContents(), ['2 cartões', '1 cartão', '4 cartões', '2 cartões', '1 cartão', '2 cartões', '3 cartões']);
  assert.match(await page.locator('.dept').first().locator('.dept-head').textContent(), /2 pendentes/);
  assert.equal(await page.locator('.dept .row').count(), N_CARDS - N_EARLY, 'toda pendência está em algum bloco');
  // cada cartão mostra o departamento no detalhe
  await tap(pick(page, 'Uma porta nova'));
  assert.match(await page.locator('#ap-detail .detail-hero').textContent(), /Concorrentes/);
  // a linha de departamentos conta com os outros filtros: o botão "Anúncios" diz 2 e filtra
  const adBtn = page.locator('.dept-filters .filter', { hasText: 'Anúncios' });
  assert.equal((await adBtn.locator('.n').textContent()).trim(), '2');
  await tap(adBtn);
  assert.equal(await adBtn.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.locator('.dept .dept-name').allTextContents(), ['Anúncios']);
  assert.equal(await page.locator('.dept .row').count(), 2);
  // tocar de novo no mesmo botão volta a "todos"; "Todos os departamentos" também
  await tap(adBtn);
  assert.equal(await page.locator('.dept').count(), 7);
  // mudar o estado muda as contagens dos departamentos: nos decididos, o Anúncios só tem a D-13? (no começo ninguém decidiu o D-13)
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Decididos' }));
  assert.deepEqual(await page.locator('.dept .dept-name').allTextContents(), ['Produtos', 'Copy e ativos', 'Canais e voz', 'Plataforma e regras'], 'os nove decididos no começo: D-05 e D-06 (Produtos), D-08 e D-09 (Copy e ativos), D-02 e D-11 (Canais), D-03, D-10 e D-01 (Plataforma)');
  await ctx.close();
});

test('recolher um bloco esconde só os cartões dele e fica lembrado; a pesquisa acha pelo nome do departamento', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  const head = page.locator('#dept-h-paginas .dept-head');
  assert.equal(await head.getAttribute('aria-expanded'), 'true');
  await tap(head);
  assert.equal(await page.locator('#dept-h-paginas .dept-head').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#dept-b-paginas').isVisible(), false);
  assert.equal(await page.locator('#dept-b-produtos').isVisible(), true, 'os outros blocos seguem abertos');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('homefy-painel-v5')).collapsed), ['paginas']);
  // o detalhe do cartão selecionado não depende de o bloco estar aberto
  assert.equal(await page.locator('#ap-detail').count(), 1);
  await tap(page.locator('#dept-h-paginas .dept-head'));
  assert.equal(await page.locator('#dept-b-paginas').isVisible(), true);
  // pesquisar o nome do departamento acha os cartões dele, mesmo sem a frase no título
  await page.locator('#ap-q').fill('Canais e voz');
  await settle(page);
  assert.deepEqual(await page.locator('.dept .dept-name').allTextContents(), ['Canais e voz']);
  await ctx.close();
});

test('a visão geral mostra o que espera por departamento, e tocar leva à fila daquele departamento', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'visao-geral');
  const pills = await page.locator('.dept-pill').allTextContents();
  assert.equal(pills.length, 7);
  assert.match(pills[0], /Produtos\s*2/);
  assert.match(pills[2], /Páginas e loja\s*4/);
  await tap(page.locator('.dept-pill', { hasText: 'Páginas e loja' }));
  assert.equal((await page.locator('#content h2').first().textContent()).trim(), 'Centro de aprovações');
  assert.deepEqual(await page.locator('.dept .dept-name').allTextContents(), ['Páginas e loja']);
  assert.equal(await page.locator('.dept .row').count(), 4);
  await ctx.close();
});

test('aprovar grava a decisão com a versão e deixa uma linha na atividade', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(page.locator('#btn-approve-D-04'));
  await page.waitForFunction(() => window.__writes.some((w) => w[1] === 'decisions/D-04'));
  const w = (await writes(page)).find((x) => x[1] === 'decisions/D-04');
  assert.equal(w[0], 'set');
  assert.equal(w[2].status, 'approved');
  assert.equal(w[2].version, 1);
  assert.equal(w[2].title, 'A1 em dois modos: link submetido e descoberta proativa');
  assert.ok(/^20\d\d-\d\d-\d\dT/.test(w[2].decidedAt));
  assert.ok((await writes(page)).some((x) => x[1].startsWith('activity/') && /aprovou D-04/.test(x[2].text)));
  assert.equal((await page.locator('#nav-op-list .nav-count').textContent()).trim(), String(N_CARDS - N_EARLY - 1));
  assert.match(await page.locator('#dz-D-04').textContent(), /Aprovada/);
  await ctx.close();
});

test('ajustar exige a nota; com a nota, grava e devolve ao agente', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(pick(page, 'NEEDS_DATA'));
  await tap(page.locator('#dz-D-07 .btn', { hasText: 'Ajustar' }));
  await tap(page.locator('#dz-D-07 .btn', { hasText: 'Devolver com ajuste' }));
  assert.match(await page.locator('#help-D-07').textContent(), /Escreva na nota/);
  assert.equal((await writes(page)).length, 0);
  await page.locator('#note-D-07').fill('Vale, mas o custo ausente deve pedir o frete também.');
  await tap(page.locator('#dz-D-07 .btn', { hasText: 'Devolver com ajuste' }));
  await page.waitForFunction(() => window.__db.get('decisions/D-07'));
  const saved = await page.evaluate(() => window.__db.get('decisions/D-07'));
  assert.equal(saved.status, 'adjust');
  assert.equal(saved.note, 'Vale, mas o custo ausente deve pedir o frete também.');
  assert.match(await page.locator('#dz-D-07').textContent(), /Devolvido ao agente/);
  await ctx.close();
});

test('uma nota digitada e abandonada num cartão não vaza para outro', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(pick(page, 'NEEDS_DATA'));
  await tap(page.locator('#dz-D-07 .btn', { hasText: 'Ajustar' }));
  await page.locator('#note-D-07').fill('só uma conversa');
  await tap(pick(page, 'Horário silencioso'));
  await tap(page.locator('#btn-approve-D-12'));
  await page.waitForFunction(() => window.__db.get('decisions/D-12'));
  assert.equal((await page.evaluate(() => window.__db.get('decisions/D-12'))).note, '');
  await ctx.close();
});

test('adiar pede uma data, grava a volta e conta o adiamento; voltar a pendente guarda a contagem', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(pick(page, 'Pipeline separado de tema'));
  await tap(page.locator('#dz-D-14 .btn', { hasText: 'Adiar' }));
  await tap(page.locator('#dz-D-14 .btn', { hasText: 'Adiar' }).last());
  assert.match(await page.locator('#help-D-14').textContent(), /Escolha até quando/);
  await tap(page.locator('#dz-D-14 .seg button', { hasText: '3 dias' }));
  await tap(page.locator('#dz-D-14 .head-actions .btn', { hasText: /^Adiar$/ }));
  await page.waitForFunction(() => window.__db.get('decisions/D-14'));
  const saved = await page.evaluate(() => window.__db.get('decisions/D-14'));
  assert.equal(saved.status, 'deferred');
  assert.equal(saved.deferCount, 1);
  assert.equal(Date.parse(saved.deferUntil), Date.parse(NOW) + 3 * 86400000);
  assert.match(await page.locator('#dz-D-14').textContent(), /Adiada/);
  await tap(page.locator('#dz-D-14 .btn', { hasText: 'Voltar a pendente' }));
  await page.waitForFunction(() => window.__db.get('decisions/D-14').status === 'pending');
  assert.equal((await page.evaluate(() => window.__db.get('decisions/D-14'))).deferCount, 1);
  await ctx.close();
});

test('rejeitar pede um motivo e uma confirmação na própria página; Esc cancela e devolve o foco', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(pick(page, 'Estratégia da Homefy'));
  await tap(page.locator('#dz-D-15 .btn-danger', { hasText: 'Rejeitar' }));
  await tap(page.locator('#dz-D-15 .btn-danger', { hasText: 'Confirmar rejeição' }));
  assert.match(await page.locator('#help-D-15').textContent(), /Escolha um motivo/);
  await tap(page.locator('#dz-D-15 .reasons .chip', { hasText: 'Outro' }));
  await tap(page.locator('#dz-D-15 .btn-danger', { hasText: 'Confirmar rejeição' }));
  assert.match(await page.locator('#help-D-15').textContent(), /Escreva na nota/);
  await page.locator('#note-D-15').fill('Prefiro preencher eu mesmo.');
  await tap(page.locator('#dz-D-15 .btn-danger', { hasText: 'Confirmar rejeição' }));
  assert.equal(await page.locator('#modal.open').count(), 1);
  assert.match(await page.locator('#modal').textContent(), /Rejeitar "Estratégia da Homefy/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#modal.open').count(), 0);
  assert.equal((await writes(page)).filter((w) => w[1] === 'decisions/D-15').length, 0);
  await tap(page.locator('#dz-D-15 .btn-danger', { hasText: 'Confirmar rejeição' }));
  await tap(page.locator('#modal .btn-danger'));
  await page.waitForFunction(() => window.__db.get('decisions/D-15'));
  const saved = await page.evaluate(() => window.__db.get('decisions/D-15'));
  assert.equal(saved.status, 'rejected');
  assert.deepEqual(saved.reasons, ['Outro']);
  assert.equal(saved.note, 'Prefiro preencher eu mesmo.');
  await ctx.close();
});

test('com o banco recusando, a decisão não aparece como gravada', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'aprovacoes');
  await page.evaluate(() => { window.__fail = 'invalid_argument'; });
  await tap(page.locator('#btn-approve-D-04'));
  await page.waitForSelector('#toast.show');
  assert.match(await page.locator('#toast').textContent(), /recusou/);
  assert.equal(await page.evaluate(() => window.__db.has('decisions/D-04')), false);
  assert.match(await page.locator('#dz-D-04').textContent(), /Aprovar a recomendação/);
  await ctx.close();
});

test('exemplos: aparecem marcados, não entram na contagem do dono e decidir neles não grava nada', async () => {
  const { ctx, page } = await open();
  await go(page, 'aprovacoes');
  assert.match(await page.locator('.demo-ribbon').textContent(), /Exemplos ligados/);
  assert.equal((await page.locator('#nav-op-list .nav-count').textContent()).trim(), String(N_CARDS - N_EARLY), 'só os reais contam no selo');
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Pendentes' }));
  await tap(pick(page, 'gerar os vídeos dos 5 conceitos'));
  assert.match(await page.locator('#ap-detail').textContent(), /Exemplo/);
  await tap(page.locator('#btn-approve-demo-g4-fsr')); // tem custo: pede confirmação
  assert.match(await page.locator('#modal').textContent(), /até US\$ 90,00/);
  await tap(page.locator('#modal .btn-primary'));
  await settle(page, 200);
  assert.match(await page.locator('#toast').textContent(), /Exemplo: nada foi gravado/);
  assert.equal((await writes(page)).length, 0);
  assert.match(await page.locator('#dz-demo-g4-fsr').textContent(), /Aprovada/);
  await ctx.close();
});

test('um cartão real de operação: campo obrigatório, prazo, versão invalidada e prazo vencido', async () => {
  const seed = {
    ...EARLY_DECISIONS,
    'cards/c1': realCard({ title: 'Produto que pede o custo', inputs: [{ key: 'unit_cost', label: 'Custo unitário (US$)', kind: 'money', required: true, hint: 'Do fornecedor.' }], costCents: 5000 }),
    'cards/c2': realCard({ title: 'Cartão que mudou de versão', version: 2 }),
    'cards/c3': realCard({ title: 'Cartão que venceu', expiresAt: '2026-10-19T10:00:00Z' }),
    'cards/c4': realCard({ title: 'Cartão aprovado fora do prazo', expiresAt: '2026-10-19T10:00:00Z' }),
    'decisions/c4': { status: 'approved', version: 1, note: '', title: 'x', decidedAt: '2026-10-19T12:00:00Z' },
    'decisions/c2': { status: 'approved', version: 1, note: '', title: 'x', decidedAt: '2026-10-19T11:00:00Z' },
    'products/p1': { name: 'Produto real', stage: 1, state: 'working', updatedAt: '2026-10-19T09:00:00Z' },
  };
  const { ctx, page } = await open({ seed });
  await demoOff(page);
  await go(page, 'aprovacoes');
  assert.equal((await page.locator('#nav-op-list .nav-count').textContent()).trim(), String(N_CARDS - N_EARLY + 2), 'os do projeto + c1 + c2 invalidado; o c3 venceu');
  await tap(pick(page, 'Produto que pede o custo'));
  assert.match(await page.locator('#ap-detail').textContent(), /Porta 1 · Seleção do produto/);
  assert.match(await page.locator('#ap-detail').textContent(), /Em palavras simples/);
  await tap(page.locator('#btn-approve-c1'));
  assert.match(await page.locator('#help-c1').textContent(), /Falta preencher/);
  assert.match(await page.locator('#inp-c1-unit_cost-err').textContent(), /Preencha/);
  await page.locator('#inp-c1-unit_cost').fill('abc');
  await tap(page.locator('#btn-approve-c1'));
  assert.match(await page.locator('#inp-c1-unit_cost-err').textContent(), /Não entendi/);
  await page.locator('#inp-c1-unit_cost').fill('6,20');
  await tap(page.locator('#btn-approve-c1'));
  assert.match(await page.locator('#modal').textContent(), /até US\$ 50,00/);
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.get('decisions/c1'));
  const saved = await page.evaluate(() => window.__db.get('decisions/c1'));
  assert.equal(saved.status, 'approved');
  assert.deepEqual(saved.adjustments, { unit_cost: 620 }, 'dinheiro entra como centavos inteiros');
  await tap(pick(page, 'Cartão que mudou de versão'));
  assert.match(await page.locator('#dz-c2').textContent(), /Aprovação invalidada/);
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Vencidos' }));
  await tap(pick(page, 'Cartão que venceu'));
  assert.match(await page.locator('#dz-c3').textContent(), /Venceu sem resposta: nada foi feito/);
  assert.equal(await page.locator('#btn-approve-c3').count(), 0, 'cartão vencido não decide');
  // Uma aprovação gravada DEPOIS do prazo não vale (INV-002): o cartão segue vencido e a tela diz por quê.
  await tap(pick(page, 'Cartão aprovado fora do prazo'));
  assert.match(await page.locator('#dz-c4').textContent(), /a decisão gravada depois dele não vale/);
  assert.equal(await page.locator('#btn-approve-c4').count(), 0);
  // o produto aparece no pipeline esperando o dono
  await go(page, 'pipeline');
  assert.match(await page.locator('#view-pipeline table').textContent(), /Produto real/);
  await ctx.close();
});

test('modo sombra: só conta a decisão que vale (no prazo, na versão atual e decidida), não a vencida, a invalidada nem o adiamento', async () => {
  const seed = {
    ...OWNER_DECISIONS,
    'cards/s1': realCard({ title: 'Aprovado no prazo', expiresAt: '2026-10-25T10:00:00Z' }),
    'decisions/s1': { status: 'approved', version: 1, note: '', title: 'x', decidedAt: '2026-10-19T12:00:00Z' },
    'cards/s2': realCard({ title: 'Aprovado fora do prazo', expiresAt: '2026-10-19T10:00:00Z' }),
    'decisions/s2': { status: 'approved', version: 1, note: '', title: 'x', decidedAt: '2026-10-19T12:00:00Z' },
    'cards/s3': realCard({ title: 'Versão mudou', version: 2, expiresAt: '2026-10-25T10:00:00Z' }),
    'decisions/s3': { status: 'approved', version: 1, note: '', title: 'x', decidedAt: '2026-10-19T12:00:00Z' },
    'cards/s4': realCard({ title: 'Adiado', expiresAt: '2026-10-25T10:00:00Z' }),
    'decisions/s4': { status: 'deferred', version: 1, note: '', title: 'x', decidedAt: '2026-10-19T12:00:00Z', deferUntil: '2026-10-22T12:00:00Z', deferCount: 1 },
    'products/p1': { name: 'Produto real', stage: 1, state: 'working', updatedAt: '2026-10-19T09:00:00Z' },
  };
  const { ctx, page } = await open({ seed });
  await demoOff(page);
  await go(page, 'aprovacoes');
  const txt = (await page.locator('#view-aprovacoes').textContent()).replace(/\s+/g, ' ');
  assert.match(txt, /Concordância\s*100%\s*1 decisões de operação/, 'só a aprovada no prazo e na versão atual conta; vencida, invalidada e adiada não');
  await ctx.close();
});

test('cartão aplicado fica travado: a decisão não muda mais aqui', async () => {
  const seed = { ...OWNER_DECISIONS, 'cards/c9': realCard({ title: 'Página publicada', gate: 3, appliedAt: '2026-10-19T14:00:00Z', appliedNote: 'Publicada pelo X1.' }), 'decisions/c9': { status: 'approved', version: 1, note: '', title: 'x', decidedAt: '2026-10-19T12:00:00Z' } };
  const { ctx, page } = await open({ seed });
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Decididos' }));
  await tap(pick(page, 'Página publicada'));
  assert.match(await page.locator('#dz-c9').textContent(), /Aplicado em/);
  assert.equal(await page.locator('#dz-c9 .btn').count(), 0);
  await ctx.close();
});

test('a resposta do agente aparece no cartão e devolve o cartão ajustado à fila do dono (o caso do D-01)', async () => {
  const seed = { ...EARLY_DECISIONS, 'replies/D-01': { items: [{ at: '2026-10-19T23:00:00Z', text: 'Imagine uma casa com a planta original.' }] } };
  const { ctx, page } = await open({ seed });
  await demoOff(page);
  await go(page, 'aprovacoes');
  // A resposta é mais nova que o ajuste: o cartão está em Pendentes (e conta no sino), não em Devolvidos.
  await tap(pick(page, 'O handoff entra'));
  assert.match(await page.locator('#ap-detail .reply').textContent(), /Imagine uma casa com a planta original/);
  assert.match(await page.locator('#ap-detail').textContent(), /O agente respondeu à sua nota de ajuste/);
  assert.match(await page.locator('#ap-detail .saved').first().textContent(), /Devolvida com ajuste/);
  assert.equal(await page.locator('#btn-approve-D-01').count(), 1, 'os botões de decidir voltaram');
  assert.equal(await page.locator('.filters').first().locator('.filter', { hasText: 'Devolvidos' }).locator('.n').textContent(), '0', 'D-01 saiu de Devolvidos (era o único devolvido no começo)');
  // O dono aprova de novo: vale a decisão nova, e a resposta (mais velha) não reabre.
  await tap(page.locator('#btn-approve-D-01'));
  await settle(page);
  const w = (await writes(page)).filter(([, p]) => p === 'decisions/D-01');
  assert.equal(w.length, 1);
  assert.equal(w[0][2].status, 'approved');
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Decididos' }));
  assert.match(await page.locator('#ap-detail').textContent(), /Aprovada/);
  await ctx.close();
});

test('uma resposta ANTERIOR à decisão não reabre o cartão', async () => {
  const seed = { ...EARLY_DECISIONS, 'replies/D-01': { items: [{ at: '2026-10-19T20:00:00Z', text: 'Resposta velha.' }] } };
  const { ctx, page } = await open({ seed });
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Devolvidos' }));
  assert.equal(await page.locator('.list .row', { hasText: 'O handoff entra' }).count(), 1);
  assert.equal(await page.locator('#btn-approve-D-01').count(), 0);
  await ctx.close();
});

test('os cartões com resposta do agente ganham um chip e um filtro, que mostra todos os estados', async () => {
  const seed = { ...EARLY_DECISIONS, 'replies/D-06': { items: [{ at: '2026-10-19T23:30:00Z', text: 'Qual fonte de TikTok você quer?' }] }, 'replies/D-01': { items: [{ at: '2026-10-19T23:30:00Z', text: 'Explicação simples.' }] } };
  const { ctx, page } = await open({ seed });
  await demoOff(page);
  await go(page, 'aprovacoes');
  const filter = page.locator('.filters').nth(1).locator('.filter', { hasText: 'Com resposta do agente' });
  assert.equal((await filter.locator('.n').textContent()).trim(), '2');
  await tap(filter);
  assert.equal(await page.locator('.list .row').count(), 2);
  assert.equal(await page.locator('.list .row .chip', { hasText: 'Resposta do agente' }).count(), 2);
  assert.match(await page.locator('#ap-detail .reply').first().textContent(), /Resposta do agente/);
  await tap(filter);
  assert.equal(await filter.getAttribute('aria-pressed'), 'false');
  await ctx.close();
});

test('"O que eu fiz com a sua resposta" aparece enquanto a decisão gravada é a que foi aplicada, e some se o dono mudar de ideia', async () => {
  const { ctx, page } = await openAnswered();
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(page.locator('.filters').first().locator('.filter', { hasText: 'Decididos' }));
  await tap(pick(page, 'Ordem dos marcos'));
  assert.match(await page.locator('#ap-detail').textContent(), /O que eu fiz com a sua resposta[\s\S]*M5a[\s\S]*M5b/);
  // D-06 foi aprovada na segunda rodada: o texto diz o que mudou no roteiro.
  await tap(pick(page, 'Fonte de TikTok'));
  assert.match(await page.locator('#ap-detail').textContent(), /O que eu fiz com a sua resposta[\s\S]*Aprovada a recomendação[\s\S]*WinningHunter/);
  // O dono volta a pendente: a decisão gravada deixa de ser a aplicada, e o bloco some.
  await tap(page.locator('#ap-detail').getByRole('button', { name: /Voltar a pendente/ }));
  await settle(page);
  assert.equal(await page.locator('#ap-detail').getByText('O que eu fiz com a sua resposta').count(), 0);
  await ctx.close();
});

// ---------------------------------------------------------------------------------------------------------------
test('em tela de toque (celular) os alvos têm 44 px e nada passa da borda', async () => {
  const { ctx, page } = await open({ width: 400, height: 860, touch: true });
  await demoOff(page);
  for (const v of ['aprovacoes', 'testes', 'performance', 'autonomia']) {
    await go(page, v);
    await settle(page, 80);
    const small = await page.evaluate(() => [...document.querySelectorAll('#content button, #content input, #content textarea, #content select, .topbar button, .tabbar button')]
      // Os chips-botão mantêm o desenho de 24 px e ganham a área de toque por um ::after de 44 px; o texto corrido (.linkbtn) fica de fora.
      .filter((el) => el.offsetParent !== null && !el.classList.contains('linkbtn') && !(el.classList.contains('chip') && getComputedStyle(el, '::after').content !== 'none'))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.height > 0 && r.height < 43.5)
      .map(({ el, r }) => (el.className || el.tagName) + ' ' + Math.round(r.height) + 'px "' + (el.textContent || el.id || '').trim().slice(0, 28) + '"'));
    assert.deepEqual(small, [], 'alvos menores que 44 px em ' + v + ': ' + small.join(' | '));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(overflow, 0, 'rolagem lateral em ' + v + ' (toque, 400 px)');
  }
  await ctx.close();
});

test('acessibilidade: o conteúdo inteiro não é uma região ao vivo (o leitor de tela não relê a página a cada redesenho) e há um só <main>', async () => {
  const { ctx, page } = await open();
  await page.waitForSelector('#view-visao-geral');
  assert.equal(await page.locator('#content').getAttribute('aria-live'), null);
  assert.equal(await page.locator('main').count(), 1);
  // As únicas regiões ao vivo são os avisos curtos: o aviso (toast) e os contadores de lista.
  const live = await page.evaluate(() => [...document.querySelectorAll('[aria-live]')].map((e) => e.id || e.className));
  for (const l of live) assert.match(l, /toast|counter/, 'região ao vivo inesperada: ' + l);
  await ctx.close();
});

test('testes: cada plano de exemplo é julgado pela regra certa e o conjunto de regras muda o veredito', async () => {
  const { ctx, page } = await open();
  await go(page, 'testes');
  const expectText = async (title, re) => {
    await tap(pick(page, title));
    assert.match(await page.locator('#te-detail .verdict').textContent(), re, title);
  };
  await expectText('FSR_C01 · Antes e depois', /Candidato a escala: 4 compras confirmadas na Shopify a CPA de US\$ 11,00/);
  await expectText('FSR_C02', /Pausar agora: gastou US\$ 27,65 sem nenhuma compra/);
  await expectText('FSR_C03', /Passou no critério de sucesso.*rastreamento diverge/);
  await expectText('FSR_C01_h2_v1', /Pode subir o orçamento diário de US\$ 20,00 para US\$ 24,00/);
  // O teto diário da conta soma só os conjuntos registrados aqui, e diz que as campanhas de fora não entram.
  assert.match((await page.locator('#te-detail .verdict').textContent()).replace(/\s+/g, ' '), /Soma dos conjuntos registrados aqui depois do passo: US\$ \d+,\d\d de US\$ 500,00 \(teto diário da conta\)\. Campanhas fora do painel não entram na conta/);
  await tap(pick(page, 'FSR_C01 · Antes e depois'));
  await tap(page.locator('.seg button', { hasText: 'Handoff' }));
  assert.match(await page.locator('#te-detail .verdict').textContent(), /Teste em andamento, sem gatilho/);
  await tap(page.locator('.seg button', { hasText: 'Dono' }));
  assert.match(await page.locator('#te-detail .verdict').textContent(), /Candidato a escala/);
  assert.equal(await page.locator('#te-detail .preset-compare > div').count(), 3);
  assert.match(await page.locator('#te-detail .bar-svg').first().getAttribute('aria-label'), /Gasto de US\$ 44,00, 2,39 vezes/);
  await page.screenshot({ path: `${OUT}/testes-detalhe.png`, clip: { x: 520, y: 0, width: 800, height: 1100 } });
  await ctx.close();
});

test('testes: lançar o dia valida os campos e, num exemplo, só muda a memória', async () => {
  const { ctx, page } = await open();
  await go(page, 'testes');
  await tap(pick(page, 'FSR_C02'));
  await tap(page.locator('form[aria-label="Lançar o dia"] button[type=submit]'));
  assert.match(await page.locator('#day-demo-t2-spend-err').textContent(), /Digite o gasto/);
  assert.match(await page.locator('#day-demo-t2-p-err').textContent(), /inteiro/);
  await page.locator('#day-demo-t2-spend').fill('3,00');
  await page.locator('#day-demo-t2-p').fill('1');
  await page.locator('#day-demo-t2-m').fill('x');
  await tap(page.locator('form[aria-label="Lançar o dia"] button[type=submit]'));
  assert.match(await page.locator('#day-demo-t2-m-err').textContent(), /inteiro ou deixe em branco/);
  await page.locator('#day-demo-t2-m').fill('1');
  await tap(page.locator('form[aria-label="Lançar o dia"] button[type=submit]'));
  await settle(page, 200);
  assert.equal((await writes(page)).length, 0);
  assert.match(await page.locator('#te-detail table').textContent(), /US\$ 3,00/);
  // Parar é parar: uma compra DEPOIS de a regra de corte rápido ter disparado não desfaz a pausa; o painel diz quando disparou e quanto se gastou depois.
  const v = await page.locator('#te-detail .verdict').textContent();
  assert.match(v, /Pausar agora/);
  assert.match(v, /isso já valia em \d\d\/\d\d\/\d{4}/);
  assert.match(v, /Depois disso foram gastos mais US\$ 3,00/);
  await ctx.close();
});

test('testes: um teste real grava o dia em testdays e a marcação de pausado em tests', async () => {
  const seed = {
    ...OWNER_DECISIONS,
    'tests/rt1': { phase: 'test', status: 'running', concept: 'RT_C01 · Conceito real', productName: 'Produto real', envelope: { priceCents: 2990, landedCents: 940, feeBps: 290, feeFixedCents: 30, returnsBps: 300 }, atcBelowMedian: true, design: {} },
    'testdays/rt1_2026-10-17': { testId: 'rt1', date: '2026-10-17', spendCents: 1100, purchases: 0, metaPurchases: 0 },
  };
  const { ctx, page } = await open({ seed });
  await go(page, 'testes');
  assert.equal(await page.locator('.demo-ribbon').count(), 0, 'com dado real, os exemplos começam desligados');
  assert.match(await page.locator('#te-detail').textContent(), /RT_C01 · Conceito real/);
  assert.match(await page.locator('#te-detail').textContent(), /Falta: a decisão que o teste informa/);
  await page.locator('#day-rt1-date').fill('2026-10-18');
  await page.locator('#day-rt1-spend').fill('11');
  await page.locator('#day-rt1-p').fill('0');
  await page.locator('#day-rt1-m').fill('0');
  await tap(page.locator('form[aria-label="Lançar o dia"] button[type=submit]'));
  await page.waitForFunction(() => window.__db.has('testdays/rt1_2026-10-18'));
  assert.deepEqual(await page.evaluate(() => window.__db.get('testdays/rt1_2026-10-18')), { testId: 'rt1', date: '2026-10-18', spendCents: 1100, purchases: 0, metaPurchases: 0 });
  assert.match(await page.locator('#te-detail table').textContent(), /18\/10\/2026/);
  // marcar como pausado: confirmação na página e atualização do teste
  await tap(page.locator('#te-detail .btn-danger', { hasText: 'Marquei como pausado' }));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.get('tests/rt1').status === 'ended');
  assert.equal((await page.evaluate(() => window.__db.get('tests/rt1'))).endReason, 'WAIT_MIN_READ');
  await ctx.close();
});

test('testes: as calculadoras dão os números das skills', async () => {
  const { ctx, page } = await open();
  await go(page, 'testes');
  await tap(page.locator('.tab', { hasText: 'Calculadoras' }));
  const env = (await page.locator('#view-testes .calc-out').first().textContent()).replace(/\s+/g, ' ');
  assert.match(env, /Margem por pedido\s*US\$ 18,43/);
  assert.match(env, /CPA de equilíbrio\s*US\$ 18,43/);
  assert.match(env, /ROAS de equilíbrio\s*1,62/);
  assert.match(env, /CPA alvo\s*US\$ 12,90/);
  assert.match(env, /Teto por conceito\s*US\$ 55,29/);
  assert.match(env, /Orçamento diário\s*US\$ 11/);
  assert.match(env, /US\$ 18,20/, 'o pico: 14,00 × 1,3');
  await page.locator('#ce-unit').fill('');
  assert.match(await page.locator('#view-testes .calc-out').first().textContent(), /falta custo posto/);
  await page.locator('#ce-unit').fill('6,10');
  await page.locator('#ce-price').fill('6,27');
  assert.match(await page.locator('#view-testes .calc-out').first().textContent(), /KIT_ONLY/);
  const sample = (await page.locator('#view-testes .calc-out').nth(1).textContent()).replace(/\s+/g, ' ');
  assert.match(sample, /3\.827/);
  assert.match(sample, /Direcional/);
  const split = (await page.locator('#view-testes .calc-out').nth(2).textContent()).replace(/\s+/g, ' ');
  assert.match(split, /Inconclusivo/);
  assert.match(split, /9 a 1/);
  await page.locator('#cp-a').fill('9');
  await page.locator('#cp-b').fill('1');
  assert.match(await page.locator('#view-testes .calc-out').nth(2).textContent(), /Vantagem clara/);
  await tap(page.locator('.tab', { hasText: 'Regras' }));
  const table = (await page.locator('#view-testes table').first().textContent()).replace(/\s+/g, ' ');
  assert.match(table, /gasto ≥ 1,5× o equilíbrio e zero compras, com o carrinho abaixo da mediana da conta/);
  assert.match(table, /gasto ≥ 2× o equilíbrio e zero compras/);
  assert.match(table, /≥ 5 compras em ≥ 3 dias com CPA ≤ o alvo \(0,7× o equilíbrio\) e 0,8× o equilíbrio/);
  await ctx.close();
});

test('performance: o dinheiro da semana, a fadiga, o funil e a medição', async () => {
  const { ctx, page } = await open();
  await go(page, 'performance');
  const rows = (await page.locator('#view-performance table tbody tr').allTextContents()).map((t) => t.replace(/\s+/g, ' '));
  assert.equal(rows.length, 4);
  assert.match(rows[3], /−US\$ 124,37/);
  assert.match(rows[3], /Abaixo do equilíbrio/);
  assert.match(rows[0], /US\$ 280,34/);
  await page.screenshot({ path: `${OUT}/performance-dinheiro.png`, fullPage: true });
  await tap(page.locator('.tab', { hasText: 'Fadiga' }));
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Fadiga de gancho/);
  assert.match(await page.locator('#view-performance .verdict').textContent(), /3 ganchos novos/);
  await page.locator('#cf-wd').fill('30'); // o hold também cai: vira fadiga de conceito
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Fadiga de conceito/);
  await page.locator('#cf-xl').fill('4');
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Aprendendo/);
  await tap(page.locator('.tab', { hasText: 'Funil' }));
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Quebrou em: Adicionar ao carrinho/);
  assert.match(await page.locator('#view-performance .verdict').textContent(), /promessa do anúncio/);
  await page.locator('#cn-n-sessions').fill('100');
  await page.locator('#cn-n-linkClicks').fill('50');
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Amostra pequena/);
  await tap(page.locator('.tab', { hasText: 'Medição' }));
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Divergência de 30%.*acima do limite de 25%/);
  await page.locator('#cm-s').fill('0');
  assert.match(await page.locator('#view-performance .verdict').textContent(), /a Shopify não achou nenhuma/);
  await ctx.close();
});

test('testes: a escala mostra a janela, o teto sai da regra e a calculadora não troca campo quebrado por zero', async () => {
  const { ctx, page } = await open();
  await go(page, 'testes');
  // Escala: os números são os da janela (os últimos dias), não a vida inteira, e não há teto de teste.
  await tap(pick(page, 'FSR_C01_h2_v1'));
  const bars = (await page.locator('#te-detail .bar-label').allTextContents()).map((x) => x.replace(/\s+/g, ' '));
  assert.match(bars[0], /Gasto nos últimos \d+ dias/);
  assert.match(bars[0], /Sem teto de teste \(escala\)/);
  assert.match(bars[1], /\(nos últimos \d+ dias\)/);
  assert.match(await pick(page, 'FSR_C01_h2_v1').textContent(), /últimos \d+ dias: US\$/, 'a lista também diz que o total é da janela');
  // Teste: o teto mostrado é o da regra (o menor entre US$ 75 e 3× o equilíbrio).
  await tap(pick(page, 'FSR_C01 · Antes e depois'));
  assert.match((await page.locator('#te-detail .bar-label').first().textContent()).replace(/\s+/g, ' '), /Teto do teste US\$ 55,29/);
  await tap(page.locator('.tab', { hasText: 'Calculadoras' }));
  const out = () => page.locator('#view-testes .calc-out').first().textContent();
  // Taxa fixa digitada e quebrada não vira zero em silêncio; vazia vale zero.
  await page.locator('#ce-fixed').fill('0,3x');
  assert.match(await out(), /falta taxa fixa por pedido/);
  await page.locator('#ce-fixed').fill('');
  assert.match((await out()).replace(/\s+/g, ' '), /Margem por pedido\s*US\$ 18,73/, 'sem a taxa fixa de 0,30 a margem sobe');
  await page.locator('#ce-fixed').fill('0,30');
  await page.locator('#ce-sub').fill('3,0z');
  assert.match(await out(), /falta subsídio de frete/);
  await page.locator('#ce-sub').fill('0');
  // Reserva zerada avisa.
  await page.locator('#ce-fee').fill('0');
  await page.locator('#ce-fixed').fill('0');
  assert.match(await out(), /taxa de pagamento está em 0%/);
  await ctx.close();
});

test('performance: contribuição negativa com sinal, idade do anúncio obrigatória e divergência pela conta exata', async () => {
  const { ctx, page } = await open();
  await go(page, 'performance');
  await tap(page.locator('.tab', { hasText: 'Fadiga' }));
  await page.locator('#cf-xl').fill('');
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Informe há quantos dias o anúncio está no ar/);
  await page.locator('#cf-xl').fill('12');
  await tap(page.locator('.tab', { hasText: 'Funil' }));
  await page.locator('#cn-money').fill('-250,00');
  assert.match(await page.locator('#view-performance .verdict').textContent(), /a contribuição do período é −US\$ 250,00/);
  await page.locator('#cn-money').fill('2x');
  assert.match(await page.locator('#view-performance .calc-out').textContent(), /Digite a contribuição em dólares/);
  await page.locator('#cn-money').fill('');
  await tap(page.locator('.tab', { hasText: 'Medição' }));
  await page.locator('#cm-s').fill('1000');
  await page.locator('#cm-m').fill('1252');
  const v = (await page.locator('#view-performance .verdict').textContent()).replace(/\s+/g, ' ');
  assert.match(v, /Divergência de 25,2% \(Shopify 1000 contra Meta 1252\), acima do limite de 25%/);
  await page.locator('#cm-m').fill('1250');
  assert.match(await page.locator('#view-performance .verdict').textContent(), /Divergência de 25% .*dentro do limite de 25%/);
  await ctx.close();
});

test('performance: lançar a semana valida e grava em perf com a fonte', async () => {
  const { ctx, page } = await open();
  await demoOff(page);
  await go(page, 'performance');
  assert.match(await page.locator('#view-performance').textContent(), /Nenhuma leitura ainda/);
  await tap(page.locator('form[aria-label="Nova leitura"] button[type=submit]'));
  assert.match(await page.locator('#pf-rev-err').textContent(), /dólares/);
  await page.locator('#pf-day').fill('2026-10-12');
  await page.locator('#pf-rev').fill('1.000,00');
  await page.locator('#pf-orders').fill('30');
  await page.locator('#pf-cogs').fill('300');
  await page.locator('#pf-fees').fill('40');
  await page.locator('#pf-ret').fill('30');
  await page.locator('#pf-ads').fill('400');
  await tap(page.locator('form[aria-label="Nova leitura"] button[type=submit]'));
  await page.waitForFunction(() => window.__db.has('perf/2026-10-12'));
  const d = await page.evaluate(() => window.__db.get('perf/2026-10-12'));
  assert.equal(d.revenueCents, 100000);
  assert.equal(d.adSpendCents, 40000);
  assert.equal(d.source, 'lançado pelo dono');
  assert.match(await page.locator('#view-performance table tbody').textContent(), /US\$ 230,00/, '1000 − 300 − 40 − 30 − 400');
  await ctx.close();
});

// ---------------------------------------------------------------------------------------------------------------
test('agentes: dez cartões da equipe, registro sem repetir os agentes e filtro por estado', async () => {
  const { ctx, page } = await open();
  await go(page, 'agentes');
  assert.equal(await page.locator('#view-agentes article').count(), 10);
  const a7 = page.locator('#view-agentes article', { hasText: 'Estrategista de Anúncios' });
  assert.match(await a7.textContent(), /opus/);
  await a7.locator('summary').click();
  assert.match(await a7.textContent(), /budget-envelope/);
  assert.match(await a7.textContent(), /Só propõe rascunhos pausados/);
  const registry = await page.locator('#view-agentes .step-list li').count();
  assert.equal(registry, 31, '41 componentes − os 10 agentes que já estão nos cartões da equipe (a descoberta proativa do A1 fica no registro)');
  await tap(page.locator('.filters .filter', { hasText: 'Falta' }));
  assert.equal(await page.locator('#view-agentes article').count(), 0);
  assert.equal(await page.locator('#view-agentes .step-list li').count(), 12);
  await tap(page.locator('.filters .filter', { hasText: 'Depende de você' }));
  assert.equal(await page.locator('#view-agentes .step-list li').count(), 2);
  await ctx.close();
});

test('pipeline: seis fases, seis portas e os produtos de cada fase', async () => {
  const { ctx, page } = await open();
  await go(page, 'pipeline');
  assert.equal(await page.locator('#view-pipeline .flow-node').count(), 6);
  assert.equal(await page.locator('#view-pipeline .flow-gate').count(), 5, 'as portas 1, 2, 4, 5 e 6 entre as fases; a 3 fica dentro da fase 4');
  await tap(page.locator('#view-pipeline .flow-node', { hasText: 'Página e imagens' }));
  assert.match(await page.locator('#view-pipeline').textContent(), /Porta 3 · Ativos da página/);
  assert.match(await page.locator('#view-pipeline').textContent(), /Porta 4 · Oferta e página/);
  await tap(page.locator('#view-pipeline .flow-node', { hasText: 'Criativos' }));
  assert.match(await page.locator('#view-pipeline table').textContent(), /Fridge Storage Rack/);
  assert.match(await page.locator('#view-pipeline').textContent(), /CREATIVE_BRIEF/);
  await ctx.close();
});

test('autonomia: definir um teto confirma na página, valida a faixa e grava em centavos', async () => {
  const { ctx, page } = await open();
  await go(page, 'autonomia');
  assert.match(await page.locator('#view-autonomia').textContent(), /0 de 6 definidos/);
  await page.locator('#lim-ai-video-max-cents').fill('abc');
  await tap(page.locator('#view-autonomia tr', { hasText: 'Teto por vídeo' }).locator('.btn'));
  assert.match(await page.locator('#lim-ai-video-max-cents-err').textContent(), /dólares/);
  await page.locator('#lim-ai-video-max-cents').fill('500');
  await tap(page.locator('#view-autonomia tr', { hasText: 'Teto por vídeo' }).locator('.btn'));
  assert.match(await page.locator('#lim-ai-video-max-cents-err').textContent(), /Fora da faixa/);
  await page.locator('#lim-ai-video-max-cents').fill('6,00');
  await tap(page.locator('#view-autonomia tr', { hasText: 'Teto por vídeo' }).locator('.btn'));
  assert.match(await page.locator('#modal').textContent(), /Definir "Teto por vídeo" em US\$ 6,00/);
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.has('limits/ai.video_max_cents'));
  const d = await page.evaluate(() => window.__db.get('limits/ai.video_max_cents'));
  assert.equal(d.value, 600);
  assert.match(await page.locator('#view-autonomia').textContent(), /1 de 6 definidos/);
  assert.match(await page.locator('#view-autonomia').textContent(), /definido no painel, falta eu aplicar/);
  // por produto: dólares viram micro-dólares
  await page.locator('#lim-ai-cost-per-product-cap-micros').fill('12,50');
  await tap(page.locator('#view-autonomia tr', { hasText: 'por produto' }).locator('.btn'));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.has('limits/ai.cost_per_product_cap_micros'));
  assert.equal((await page.evaluate(() => window.__db.get('limits/ai.cost_per_product_cap_micros'))).value, 12500000);
  // minutos de voz: inteiro
  await page.locator('#lim-voice-daily-minutes-cap').fill('1,5');
  await tap(page.locator('#view-autonomia tr', { hasText: 'Teto diário de voz' }).locator('.btn'));
  assert.match(await page.locator('#lim-voice-daily-minutes-cap-err').textContent(), /inteiro/);
  await ctx.close();
});

test('regras e métricas: filtros, tetos e mídia; valida a faixa e as amarras, grava e limpa', async () => {
  const { ctx, page } = await open();
  await go(page, 'regras');
  const view = page.locator('#view-regras');
  assert.match(await view.textContent(), /0 de 35 definidos/);
  assert.match(await view.textContent(), /Filtros da etapa de anúncios do Winning Hunter/);
  assert.match(await view.textContent(), /Quanto gastar com mídia gerada, na página e nos anúncios/);
  const row = (text) => view.locator('tr', { hasText: text });
  // filtro: dias no ar. Mínimo e máximo se amarram
  await page.locator('#rule-wh-days-running-max').fill('90');
  await tap(row('rodando há no máximo').locator('.btn', { hasText: 'Definir' }));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.has('rules/wh.days_running_max'));
  assert.equal((await page.evaluate(() => window.__db.get('rules/wh.days_running_max'))).value, 90);
  await page.locator('#rule-wh-days-running-min').fill('120');
  await tap(row('rodando há no mínimo').locator('.btn', { hasText: 'Definir' }));
  assert.match(await page.locator('#rule-wh-days-running-min-err').textContent(), /Não pode passar de/);
  // lista de opções
  await page.locator('#rule-wh-platforms-tiktok').check();
  await tap(row('Plataformas').locator('.btn', { hasText: 'Definir' }));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.has('rules/wh.platforms'));
  assert.deepEqual((await page.evaluate(() => window.__db.get('rules/wh.platforms'))).value, ['tiktok']);
  // dinheiro em centavos; o teto da página não passa do teto geral
  await page.locator('#rule-ai-site-daily-cap-cents').fill('20,00');
  await tap(row('Teto diário de mídia da página').locator('.btn', { hasText: 'Definir' }));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.has('rules/ai.site.daily_cap_cents'));
  assert.equal((await page.evaluate(() => window.__db.get('rules/ai.site.daily_cap_cents'))).value, 2000);
  // um teto que já existe em limits/ aparece aqui e grava no mesmo lugar
  await page.locator('#rule-ai-daily-cap-cents').fill('10,00');
  await tap(row('Teto diário de IA e vídeo').locator('.btn', { hasText: 'Definir' }));
  assert.match(await page.locator('#rule-ai-daily-cap-cents-err').textContent(), /Não pode ficar abaixo de "Teto diário de mídia da página"/);
  await page.locator('#rule-ai-daily-cap-cents').fill('40,00');
  await tap(row('Teto diário de IA e vídeo').locator('.btn', { hasText: 'Definir' }));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.has('limits/ai.daily_cap_cents'));
  assert.equal((await page.evaluate(() => window.__db.get('limits/ai.daily_cap_cents'))).value, 4000);
  // razão em pontos-base e porcentagem
  await page.locator('#rule-ads-kill-cpa-x-breakeven').fill('1,3');
  await tap(row('Parar: CPA acima de').locator('.btn', { hasText: 'Definir' }));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.has('rules/ads.kill_cpa_x_breakeven'));
  assert.equal((await page.evaluate(() => window.__db.get('rules/ads.kill_cpa_x_breakeven'))).value, 13000);
  await page.locator('#rule-ads-scale-step-pct-max').fill('150');
  await tap(row('Aumento máximo de orçamento').locator('.btn', { hasText: 'Definir' }));
  assert.match(await page.locator('#rule-ads-scale-step-pct-max-err').textContent(), /0 a 100/);
  assert.match(await view.textContent(), /5 de 35 definidos/);
  // limpar um filtro: volta a "Sem filtro" e o valor fica nulo, sem apagar o documento
  await tap(row('rodando há no máximo').locator('.btn', { hasText: 'Limpar' }));
  await tap(page.locator('#modal .btn-primary'));
  await page.waitForFunction(() => window.__db.get('rules/wh.days_running_max').value === null);
  assert.match(await row('rodando há no máximo').textContent(), /Sem filtro/);
  await ctx.close();
  // o leitor vê as regras e não define nada
  const reader = await open({ owner: false });
  await go(reader.page, 'regras');
  assert.equal(await reader.page.locator('#view-regras .btn').count(), 0);
  assert.match(await reader.page.locator('#view-regras').textContent(), /Só o dono define/);
  await reader.ctx.close();
});

test('exportar o resumo passa pelo downloads (CSV com BOM e ponto e vírgula); sem downloads, avisa', async () => {
  const { ctx, page } = await open();
  await tap(page.locator('button', { hasText: 'Exportar resumo' }));
  await page.waitForFunction(() => window.__downloads.length === 1);
  const dl = await page.evaluate(() => window.__downloads[0]);
  assert.equal(dl.filename, 'homefy-aprovacoes.csv');
  assert.ok(dl.data.startsWith('﻿"ID";"Tipo"'));
  assert.ok(dl.data.includes('"D-04";"Projeto"'));
  await ctx.close();
  const b = await open({ noDownloads: true });
  await tap(b.page.locator('button', { hasText: 'Exportar resumo' }));
  await b.page.waitForSelector('#toast.show');
  assert.match(await b.page.locator('#toast').textContent(), /não está disponível/);
  await b.ctx.close();
});

test('o leitor vê tudo e não decide nem grava', async () => {
  const { ctx, page } = await open({ owner: false });
  await demoOff(page);
  assert.match(await page.locator('#content .notice').first().textContent(), /leitor/);
  await go(page, 'aprovacoes');
  assert.equal(await page.locator('#btn-approve-D-04').count(), 0);
  assert.match(await page.locator('#dz-D-04').textContent(), /Só o dono decide/);
  await go(page, 'autonomia');
  assert.equal(await page.locator('#view-autonomia input').count(), 0);
  await ctx.close();
});

test('uma cópia sem window.claude avisa e continua mostrando tudo', async () => {
  const { ctx, page } = await open({ stub: false });
  await page.waitForSelector('#content .notice.warn');
  assert.match(await page.locator('#content .notice.warn').textContent(), /não está ligada ao banco/);
  await go(page, 'aprovacoes');
  assert.ok((await page.locator('.list .row').count()) > 5);
  await ctx.close();
});

test('o painel de decisões no celular: cartão abre embaixo da lista e os botões cabem', async () => {
  const { ctx, page } = await open({ width: 400, height: 860, scheme: 'dark' });
  await demoOff(page);
  await go(page, 'aprovacoes');
  await tap(pick(page, 'Estado NEEDS_DATA'));
  await page.waitForSelector('#dz-D-07');
  const box = await page.locator('#btn-approve-D-07').boundingBox();
  assert.ok(box.width > 200 && box.x >= 0 && box.x + box.width <= 400, JSON.stringify(box));
  await page.screenshot({ path: `${OUT}/aprovacoes-celular-escuro.png`, fullPage: true });
  await ctx.close();
});
