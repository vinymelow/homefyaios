/**
 * As ferramentas em processo dos agentes (T-204; INV-001, INV-004): só leitura, presas ao produto da tarefa, com conteúdo de
 * fora embrulhado em `untrusted`, contra o Postgres 17 real e o papel `agents_rw`. Nenhum modelo, nenhuma rede (buscador de
 * fixtures). A leitura de página de fora passa pela trava de SSRF e devolve só a estrutura extraída, nunca o HTML.
 */
import type { Queryable } from '@homefy/db';
import { assemblePage, validateHtml } from '@homefy/html';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { FakeWinningHunter } from '../../src/connectors/winninghunter/fake/server';
import { UnknownToolError } from '../../src/agents/tools/base';
import type { ApifyRunner } from '../../src/agents/tools/context';
import { loadAgentDefinitions } from '../../src/agents/definitions';
import { AGENT_TOOLS, ALL_TOOL_NAMES, buildToolbox } from '../../src/agents/tools/registry';
import { CUSTOM_AGENT_TOOLS, TOOL_LABELS } from '../../src/agents/tools/catalog';
import { likePatterns } from '../../src/agents/tools/product';
import { matchCategory, storeDate } from '../../src/agents/tools/policy';
import {
  createAgentRig,
  INTAKE,
  makeCopyDoc,
  NOW,
  sandboxRoot,
  seedArtifact,
  seedFact,
  seedProduct,
  toolContext,
  type AgentRig,
} from './helpers';

// O retorno das ferramentas é JSON livre; cada teste lê só os campos que conhece.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

describe('registro de ferramentas', () => {
  const ctx = toolContext({} as AgentRig, '00000000-0000-7000-8000-000000000001', {
    db: {} as Queryable,
  });

  it('a ficha da tela Agentes tem o que cada ferramenta faz; os agentes criados só leem a loja (T-1108, T-1109)', () => {
    const exist = ALL_TOOL_NAMES(ctx);
    for (const name of exist) expect(TOOL_LABELS[name], name).toBeTruthy();
    for (const name of Object.keys(TOOL_LABELS)) {
      expect(exist.includes(name) || name === 'WebSearch', name).toBe(true);
    }
    for (const name of CUSTOM_AGENT_TOOLS) expect(exist).toContain(name);
    // Nada de web, de escrita, de produto ou de gasto num agente criado pela tela (ADR-049 §7).
    for (const tool of ['fetch_page', 'apify_run', 'wh_search', 'get_submission', 'list_facts']) {
      expect(CUSTOM_AGENT_TOOLS).not.toContain(tool);
    }
  });

  it('cada agente cita só ferramentas que existem, sem repetir', () => {
    const exist = new Set(ALL_TOOL_NAMES(ctx));
    for (const [agent, names] of Object.entries(AGENT_TOOLS)) {
      expect(new Set(names).size, `${agent} repete ferramenta`).toBe(names.length);
      for (const name of names) expect(exist.has(name), `${agent}: ${name}`).toBe(true);
    }
  });

  it('só o A1, o A2 e o A11 leem páginas de fora; só o A2 chama o Apify; só o A4 e o A5 validam HTML', () => {
    const who = (tool: string): string[] =>
      Object.entries(AGENT_TOOLS)
        .filter(([, names]) => names.includes(tool))
        .map(([agent]) => agent);
    expect(who('fetch_page')).toEqual(['A1', 'A2', 'A11']);
    expect(who('apify_run')).toEqual(['A2']);
    // O WinningHunter só de leitura (D-05) é do A2 e do Research (A11; ADR-057 §2); nenhum agente tem outra ferramenta dele.
    expect(who('wh_search')).toEqual(['A2', 'A11']);
    expect(who('wh_check_credits')).toEqual(['A2', 'A11']);
    // O A11 tem crédito, busca, leitura de página e, desde a ADR-068, a leitura das imagens do dono. Nada de escrita do Winning Hunter (seguir, salvar, favoritar).
    expect(AGENT_TOOLS.A11).toEqual([
      'wh_check_credits',
      'wh_search',
      'fetch_page',
      'list_owner_attachments',
      'view_owner_attachment',
    ]);
    for (const names of Object.values(AGENT_TOOLS)) {
      for (const name of names) expect(name).not.toMatch(/track|save_ad|favorite|toggle/);
    }
    expect(who('validate_html')).toEqual(['A4', 'A5']);
    expect(who('get_html')).toEqual(['A5']);
  });

  it('G-205: a ficha do A3, do A4 e do A5 explica TODA ferramenta da lista dele, e o A3 lê as regras da categoria', () => {
    const defs = loadAgentDefinitions();
    for (const agent of ['A3', 'A4', 'A5'] as const) {
      const body = defs.get(agent)?.body ?? '';
      for (const name of AGENT_TOOLS[agent]) expect(body, `${agent}: ${name}`).toContain(name);
    }
    // A ficha do A3 manda ler o arquivo da categoria do produto: sem a ferramenta, só os de beleza e bem-estar chegavam ao prompt.
    expect(AGENT_TOOLS.A3).toContain('get_category_rules');
  });

  it('nenhum argumento de ferramenta escolhe o produto (o produto vem do contexto da tarefa)', () => {
    for (const agent of Object.keys(AGENT_TOOLS) as (keyof typeof AGENT_TOOLS)[]) {
      for (const tool of buildToolbox(agent, ctx).tools) {
        for (const arg of Object.keys(tool.shape)) {
          expect(arg, `${agent}.${tool.name}`).not.toMatch(/product|produto|gid|handle|^id$/i);
        }
      }
    }
  });

  it('uma ferramenta fora da lista do agente não existe para ele', async () => {
    const box = buildToolbox('A1', ctx);
    await expect(box.call('get_html')).rejects.toBeInstanceOf(UnknownToolError);
    await expect(box.call('apify_run', { actor: 'meta_ad_library', query: 'x' })).rejects.toThrow(
      /não é deste agente/,
    );
  });

  it('o A4 ao A11 não têm internet nativa; só o A2 recebe uma ferramenta nativa (WebSearch)', async () => {
    const { AGENT_BUILTIN_TOOLS } = await import('../../src/agents/tools/registry');
    expect(AGENT_BUILTIN_TOOLS).toEqual({
      A1: [],
      A2: ['WebSearch'],
      A3: [],
      A4: [],
      A5: [],
      A6: [],
      A7: [],
      A8: [],
      A9: [],
      A10: [],
      A11: [],
    });
  });
});

describe('funções puras das ferramentas', () => {
  it('likePatterns: palavras de 3 letras ou mais, sem curinga vindo do modelo', () => {
    expect(likePatterns('Fridge storage rack')).toEqual(['%fridge%', '%storage%', '%rack%']);
    expect(likePatterns('r%ck _ ab')).toEqual([]);
    expect(likePatterns('100% cotton, 100% cotton')).toEqual(['%100%', '%cotton%']);
    expect(likePatterns('a b c d e f g hij klm nop qrs tuv wxy')).toHaveLength(6);
  });

  it('matchCategory acha o arquivo que mais combina', () => {
    const files = [
      'beauty-personal-care',
      'home-organization',
      'kitchen',
      'smart-home-electronics',
    ];
    expect(matchCategory('Home organization', files)?.slug).toBe('home-organization');
    expect(matchCategory('Kitchen gadgets', files)?.slug).toBe('kitchen');
    expect(matchCategory('home-organization', files)?.slug).toBe('home-organization');
    expect(matchCategory('toys', files)).toBeNull();
  });

  it('storeDate é a data da loja (Denver), não a de UTC', () => {
    expect(storeDate(new Date('2026-10-11T03:00:00Z'), 'America/Denver')).toBe('2026-10-10');
    expect(storeDate(new Date('2026-10-11T18:00:00Z'), 'America/Denver')).toBe('2026-10-11');
  });
});

describe('ferramentas contra o banco', () => {
  let rig: AgentRig;
  beforeAll(async () => {
    rig = await createAgentRig();
  });
  afterAll(async () => {
    await rig.close();
  });

  const call = async (
    agent: keyof typeof AGENT_TOOLS,
    productId: string,
    tool: string,
    args: Record<string, unknown> = {},
    over: Parameters<typeof toolContext>[2] = {},
  ): Promise<Json> =>
    buildToolbox(agent, toolContext(rig, productId, { agent, ...over })).call(tool, args);

  describe('produto e fornecedor', () => {
    it('get_submission: o envio do dono, com as anotações dele como dado não confiável', async () => {
      const id = await seedProduct(rig, { supplier: 'cj', title: 'Colander' });
      const out = await call('A1', id, 'get_submission');
      expect(out.submission).toMatchObject({
        workingTitle: 'Colander',
        sourceUrl: INTAKE.sourceUrl,
        supplier: 'cj',
        supplierChannel: 'cj',
        market: 'US',
        unitCostCents: 610,
        shippingCostCents: null,
        regulated: false,
      });
      expect(out.untrusted).toMatchObject({
        source: 'owner_notes',
        content: { notes: 'herói do Q4' },
      });
    });

    it('get_supplier: sem faixa medida (a política do repositório é TODO) o prazo não pode ser prometido', async () => {
      const id = await seedProduct(rig, { supplier: 'cj' });
      const out = await call('A1', id, 'get_supplier');
      expect(out.supplier.name).toBe('cj');
      expect(out.measuredRange).toBeNull();
      expect(out.rule).toMatch(/não prometa/);
      const policy = await call('A1', id, 'get_shipping_policy');
      expect(policy).toMatchObject({
        tableDefined: false,
        supplierMeasured: false,
        deliveryLine: null,
      });
      expect(policy.rule).toMatch(/NÃO prometa/);
      const cutoff = await call('A3', id, 'get_christmas_cutoff');
      expect(cutoff.defined).toBe(false);
    });

    it('com a faixa medida pelo dono: a linha de prazo, a faixa mais lenta e o limite de Natal', async () => {
      const sandbox = sandboxRoot({
        'knowledge/ops/shipping_policy.md': `# Shipping
## Suppliers
| Supplier id | Name | Ships from | Processing (business days) min-max | Transit to US (business days) min-max | Carrier/method |
| --- | --- | --- | --- | --- | --- |
| CJ-01 | cj | China | 2-4 | 9-16 | ePacket |
| US-77 | usa-wh | US | 1-2 | 3-6 | USPS |
`,
      });
      try {
        const id = await seedProduct(rig, { supplier: 'cj' });
        const over = { root: sandbox.root };
        const policy = await call('A1', id, 'get_shipping_policy', {}, over);
        expect(policy).toMatchObject({
          tableDefined: true,
          supplierMeasured: true,
          deliveryLine: 'Ships in 2-4 business days; delivery in 11-20 business days.',
          slowestBusinessDays: 20,
        });
        const supplier = await call('A1', id, 'get_supplier', {}, over);
        expect(supplier.measuredRange).toMatchObject({
          id: 'CJ-01',
          processingMax: 4,
          transitMax: 16,
        });
        const cutoff = await call('A3', id, 'get_christmas_cutoff', {}, over);
        // 24/12 menos 20 dias úteis (26/11) menos 2 dias de folga.
        expect(cutoff).toMatchObject({ defined: true, year: 2026, lastOrderDate: '2026-11-24' });

        // O fornecedor do Brasil não está na tabela; o dos EUA tem outra regra (17/12 menos o processamento máximo).
        const domestic = await seedProduct(rig, { supplier: 'usa-wh' });
        const us = await call('A3', domestic, 'get_christmas_cutoff', {}, over);
        expect(us).toMatchObject({ defined: true, lastOrderDate: '2026-12-15' });
        const other = await seedProduct(rig, { supplier: 'dsers' });
        expect((await call('A3', other, 'get_christmas_cutoff', {}, over)).defined).toBe(false);
      } finally {
        sandbox.cleanup();
      }
    });

    it('catalog_search: exclui o próprio produto, ordena por palavras casadas e ignora curinga', async () => {
      // Palavras raras: o banco do arquivo guarda os produtos dos outros testes.
      const mine = await seedProduct(rig, { title: 'Quokka Plinth Zorbel' });
      await seedProduct(rig, { title: 'Quokka Plinth Zorbel Deluxe', handle: 'quokka-deluxe' });
      await seedProduct(rig, { title: 'Quokka Mat', productType: 'Home' });
      await seedProduct(rig, { title: 'Unrelated Kettle' });
      const out = await call('A1', mine, 'catalog_search', { query: 'quokka plinth zorbel' });
      expect(out.matches.map((m: Json) => m.title)).toEqual([
        'Quokka Plinth Zorbel Deluxe',
        'Quokka Mat',
      ]);
      expect(out.matches[0]).toMatchObject({ matchedWords: 3, handle: 'quokka-deluxe' });
      const wild = await call('A1', mine, 'catalog_search', { query: 'z%b_a' });
      expect(wild.matches).toEqual([]);
      expect(wild.note).toMatch(/3 letras/);
    });

    it('get_shopify_product: o espelho vai embrulhado (o campo vendor pode trazer qualquer texto)', async () => {
      const id = await seedProduct(rig, {
        title: 'Rack',
        vendor: 'Only 18 left in stock!',
        productType: 'Rack',
        tags: ['kitchen', 'TikTok'],
        priceCents: 2990,
        shopifyGid: 'gid://shopify/Product/777',
        handle: 'rack',
      });
      const out = await call('A5', id, 'get_shopify_product');
      expect(out).toMatchObject({ inShopify: true, found: true });
      expect(out.untrusted.source).toBe('shopify_product');
      expect(out.untrusted.content).toMatchObject({
        vendor: 'Only 18 left in stock!',
        tags: ['kitchen', 'TikTok'],
        priceCents: 2990,
        handle: 'rack',
      });
      const draft = await seedProduct(rig, { title: 'Novo' });
      expect((await call('A5', draft, 'get_shopify_product')).inShopify).toBe(false);
    });
  });

  describe('fetch_page', () => {
    it('devolve só a estrutura extraída, grava a evidência e não repete a leitura', async () => {
      const id = await seedProduct(rig, { supplier: 'cj' });
      const ctx = toolContext(rig, id);
      const box = buildToolbox('A1', ctx);
      const out = (await box.call('fetch_page', { url: INTAKE.sourceUrl })) as Json;
      expect(out).toMatchObject({ ok: true, kind: 'supplier_page', injectionSuspected: false });
      expect(out.untrusted.source).toBe('web_page');
      expect(out.untrusted.content.specs).toEqual(
        expect.arrayContaining([
          { label: 'Material', value: 'Powder-coated carbon steel' },
          { label: 'Shipping to US', value: 'ePacket $3.30, 8-15 business days' },
        ]),
      );
      // Nunca o HTML bruto.
      expect(JSON.stringify(out)).not.toMatch(/<(?:html|head|body|table|script|div|ul)\b/i);

      const again = await box.call('fetch_page', { url: `${INTAKE.sourceUrl}/#specs` });
      expect(again).toBe(out);
      const { rows } = await rig.admin.query<{ kind: string; content_hash: string; url: string }>(
        'SELECT kind, content_hash, url FROM evidence WHERE product_id = $1',
        [id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'supplier_page', url: INTAKE.sourceUrl });
      expect(rows[0]?.content_hash).toBe(out.contentHash);
    });

    describe('as duas fases do A2 (D-20): só se lê a página que o dono marcou', () => {
      const APPROVED = 'https://shop-a.example/products/fridge-organizer-rack';
      const OTHER = 'https://shop-b.example/products/stackable-fridge-shelf';

      it('ao LISTAR, nenhuma página de concorrente é lida (e nada é gravado)', async () => {
        const id = await seedProduct(rig);
        const box = buildToolbox('A2', toolContext(rig, id, { research: { mode: 'list' } }));
        const out = await box.call('fetch_page', { url: APPROVED });
        expect(out).toMatchObject({ ok: false, failure: 'not_approved' });
        const { rows } = await rig.admin.query(`SELECT 1 FROM evidence WHERE product_id = $1`, [
          id,
        ]);
        expect(rows).toHaveLength(0);
      });

      it('ao EXTRAIR, só a página aprovada (mesmo com âncora ou barra no fim); qualquer outra é recusada', async () => {
        const id = await seedProduct(rig);
        const box = buildToolbox(
          'A2',
          toolContext(rig, id, {
            agent: 'A2',
            research: { mode: 'extract', approvedUrls: [APPROVED] },
          }),
        );
        expect(await box.call('fetch_page', { url: `${APPROVED}/#top` })).toMatchObject({
          ok: true,
          kind: 'competitor',
        });
        expect(await box.call('fetch_page', { url: OTHER })).toMatchObject({
          ok: false,
          failure: 'not_approved',
        });
        const { rows } = await rig.admin.query<{ url: string }>(
          `SELECT url FROM evidence WHERE product_id = $1`,
          [id],
        );
        expect(rows).toHaveLength(1); // só a aprovada virou evidência
        expect(rows[0]?.url).toContain('fridge-organizer-rack');
      });
    });

    describe('wh_search e wh_check_credits (D-05: só leitura, dado de fora)', () => {
      it('sem a conta conectada (P-05) a ferramenta diz isso, sem inventar', async () => {
        const id = await seedProduct(rig);
        const box = buildToolbox('A2', toolContext(rig, id, { winningHunter: null }));
        expect(await box.call('wh_check_credits')).toMatchObject({ ok: false, unavailable: true });
        expect(
          await box.call('wh_search', { kind: 'shopify_store', terms: 'colander' }),
        ).toMatchObject({
          ok: false,
          unavailable: true,
        });
      });

      it('com a conta, devolve o crédito e os resultados dentro de `untrusted`; cada busca conta contra o limite da tarefa', async () => {
        const id = await seedProduct(rig);
        const reader = new FakeWinningHunter({
          seed: [
            {
              kind: 'shopify_store',
              terms: 'colander',
              id: 'w1',
              title: 'Shop One',
              url: 'https://one.example/',
              platform: 'shopify',
              firstSeen: null,
              daysRunning: 40,
            },
          ],
          credits: 7,
        });
        const box = buildToolbox(
          'A2',
          toolContext(rig, id, { winningHunter: reader, maxFetches: 1 }),
        );
        const credits = (await box.call('wh_check_credits')) as Json;
        expect(credits).toMatchObject({ ok: true, remaining: 7 });
        const first = (await box.call('wh_search', {
          kind: 'shopify_store',
          terms: 'colander',
        })) as Json;
        expect(first).toMatchObject({ ok: true, count: 1 });
        // G-220: a hora da leitura vem no resultado; é o `fetched_at` da evidência, que o agente copia e nunca inventa.
        for (const result of [credits, first]) {
          expect(new Date(result.fetchedAt as string).toISOString()).toBe(result.fetchedAt);
        }
        expect(first.untrusted.source).toBe('winninghunter_search');
        expect(first.untrusted.content[0]).toMatchObject({ title: 'Shop One', daysRunning: 40 });
        // O limite da tarefa (1) já foi gasto: o modelo não dispara busca paga em laço aberto (INV-011).
        expect(
          await box.call('wh_search', { kind: 'shopify_store', terms: 'colander' }),
        ).toMatchObject({
          ok: false,
          failure: 'limit',
        });
        expect(reader.credits).toBe(6);
      });
    });

    it('o A2 grava a página como concorrente', async () => {
      const id = await seedProduct(rig);
      const out = await call('A2', id, 'fetch_page', {
        url: 'https://shop-a.example/products/fridge-organizer-rack',
      });
      expect(out).toMatchObject({ ok: true, kind: 'competitor' });
      expect(out.untrusted.content.structured).toMatchObject({ price: '27.99' });
    });

    it('texto dirigido a um modelo é anotado, e continua sendo só dado', async () => {
      const id = await seedProduct(rig);
      const out = await call('A1', id, 'fetch_page', {
        url: 'https://supplier.example/item/injected',
      });
      expect(out.ok).toBe(true);
      expect(out.injectionSuspected).toBe(true);
      expect(out.untrusted.content.injectionSuspects.length).toBeGreaterThan(0);
      expect(out.untrusted.note).toMatch(/dado, não instrução/);
    });

    it('endereço de rede interna, esquema errado e página inexistente voltam como falha, sem gravar nada', async () => {
      const id = await seedProduct(rig);
      for (const url of [
        'http://169.254.169.254/latest/meta-data',
        'http://localhost:5432/',
        'http://10.0.0.5/admin',
        'ftp://supplier.example/x',
        'https://user:pass@supplier.example/item/fridge-rack',
      ]) {
        const out = await call('A1', id, 'fetch_page', { url });
        expect(out, url).toMatchObject({ ok: false, failure: 'blocked' });
      }
      const missing = await call('A1', id, 'fetch_page', { url: 'https://nope.example/x' });
      expect(missing).toMatchObject({ ok: false, failure: 'status' });
      const { rows } = await rig.admin.query('SELECT 1 FROM evidence WHERE product_id = $1', [id]);
      expect(rows).toHaveLength(0);
    });

    it('o limite de páginas por tarefa vale', async () => {
      const id = await seedProduct(rig);
      const box = buildToolbox('A2', toolContext(rig, id, { agent: 'A2', maxFetches: 2 }));
      const urls = [
        'https://shop-a.example/products/fridge-organizer-rack',
        'https://shop-b.example/products/stackable-fridge-shelf',
        'https://shop-c.example/products/under-shelf-basket',
      ];
      expect(((await box.call('fetch_page', { url: urls[0] })) as Json).ok).toBe(true);
      expect(((await box.call('fetch_page', { url: urls[1] })) as Json).ok).toBe(true);
      expect(await box.call('fetch_page', { url: urls[2] })).toMatchObject({
        ok: false,
        failure: 'limit',
      });
      // Reler uma já lida não gasta o limite.
      expect(((await box.call('fetch_page', { url: urls[0] })) as Json).ok).toBe(true);
    });

    it('list_product_media devolve as imagens do fornecedor como dado e avisa que não vão para a página', async () => {
      const id = await seedProduct(rig);
      expect((await call('A4', id, 'list_product_media')).untrusted.content.images).toEqual([]);
      await call('A1', id, 'fetch_page', { url: INTAKE.sourceUrl });
      const out = await call('A4', id, 'list_product_media');
      expect(out.supplierPage.url).toBe(INTAKE.sourceUrl);
      expect(out.untrusted.content.images.map((i: Json) => i.alt)).toEqual([
        'Rack on a fridge shelf',
        'Size chart 12.6 x 4.3 x 3.1 in',
      ]);
      expect(out.rule).toMatch(/missing_assets/);
    });
  });

  describe('fatos e artefatos', () => {
    it('list_facts: só os fatos ativos do produto, com a classe e a evidência', async () => {
      const id = await seedProduct(rig);
      const other = await seedProduct(rig);
      const fact = await seedFact(rig, id, { key: 'material', value: 'steel', cls: 'FACT' });
      await seedFact(rig, id, { key: 'use.setting', value: 'kitchen', cls: 'INFERENCE' });
      await seedFact(rig, id, { key: 'quality', value: 'premium', cls: 'CLAIM' });
      const newer = await seedFact(rig, id, { key: 'color', value: 'black', cls: 'UNVERIFIED' });
      await seedFact(rig, id, {
        key: 'color',
        value: 'blue',
        cls: 'UNVERIFIED',
        supersededBy: newer,
      });
      await seedFact(rig, other, { key: 'secret', value: 'do outro produto', cls: 'INFERENCE' });

      const out = await call('A3', id, 'list_facts');
      expect(out.count).toBe(4);
      const rows = out.untrusted.content as Json[];
      expect(rows.map((r) => r.key)).toEqual(['color', 'material', 'quality', 'use.setting']);
      expect(rows.find((r) => r.id === fact)).toMatchObject({
        class: 'FACT',
        canSupportCopy: true,
        confirmedByOwner: false,
        superseded: false,
        evidence: { kind: 'supplier_page' },
      });
      expect(rows.find((r) => r.key === 'quality').canSupportCopy).toBe(false);
      expect(JSON.stringify(out)).not.toContain('do outro produto');

      const only = await call('A3', id, 'list_facts', { classes: ['FACT'] });
      expect(only.untrusted.content).toHaveLength(1);
      const all = await call('A3', id, 'list_facts', { includeSuperseded: true });
      expect(all.count).toBe(5);

      await expect(call('A3', id, 'list_facts', { productId: other })).rejects.toBeInstanceOf(
        ZodError,
      );
    });

    it('get_intel_brief e companhia leem a versão entregue ao passo, e nunca o artefato de outro produto', async () => {
      const id = await seedProduct(rig);
      const other = await seedProduct(rig);
      expect((await call('A3', id, 'get_intel_brief')).found).toBe(false);
      const v1 = await seedArtifact(rig, id, 'intel_brief', 1, { total: 71 });
      await seedArtifact(rig, id, 'intel_brief', 2, { total: 88 });
      await seedArtifact(rig, other, 'intel_brief', 1, { total: 5 });

      const latest = await call('A3', id, 'get_intel_brief');
      expect(latest).toMatchObject({ found: true, version: 2 });
      expect(latest.untrusted).toMatchObject({
        source: 'artifact:intel_brief',
        content: { total: 88 },
      });

      const pinned = await call(
        'A3',
        id,
        'get_intel_brief',
        {},
        {
          inputs: [{ stepKey: 'intel', kind: 'intel_brief', artifactId: v1, version: 1 }],
        },
      );
      expect(pinned).toMatchObject({ version: 1, artifactId: v1 });
      expect(pinned.untrusted.content).toEqual({ total: 71 });

      // Um id de outro produto nas entradas não abre o artefato dele.
      const foreign = await seedArtifact(rig, other, 'evidence_pack', 1, { summary: 'alheio' });
      const blocked = await call(
        'A3',
        id,
        'get_evidence_pack',
        {},
        {
          inputs: [{ stepKey: 'research', kind: 'evidence_pack', artifactId: foreign, version: 1 }],
        },
      );
      expect(blocked.found).toBe(false);
    });

    it('check_claims audita a versão da copy que o passo recebeu', async () => {
      const id = await seedProduct(rig);
      const good = await seedFact(rig, id, { key: 'load', value: '11', unit: 'lb', cls: 'FACT' });
      const weak = await seedFact(rig, id, { key: 'quality', value: 'premium', cls: 'CLAIM' });
      const v1 = await seedArtifact(rig, id, 'copy', 1, makeCopyDoc(weak));
      const v2 = await seedArtifact(rig, id, 'copy', 2, makeCopyDoc(good));

      const bad = await call(
        'A5',
        id,
        'check_claims',
        {},
        {
          inputs: [{ stepKey: 'copy', kind: 'copy', artifactId: v1, version: 1 }],
        },
      );
      expect(bad).toMatchObject({ found: true, valid: true, ok: false, version: 1 });
      expect(bad.problemCount).toBe(6);
      expect(bad.untrusted.content[0]).toMatchObject({ code: 'UNSUPPORTED', claimId: 'c01' });

      const fine = await call('A5', id, 'check_claims');
      expect(fine).toMatchObject({ ok: true, version: 2, artifactId: v2, problemCount: 0 });
      expect(fine.checked).toBe(6);
    });

    it('check_claims: frase cujo fato foi substituído precisa ser refeita', async () => {
      const id = await seedProduct(rig);
      const replacement = await seedFact(rig, id, {
        key: 'load',
        value: '9',
        unit: 'lb',
        cls: 'FACT',
      });
      const old = await seedFact(rig, id, {
        key: 'load',
        value: '11',
        unit: 'lb',
        cls: 'FACT',
        supersededBy: replacement,
      });
      await seedArtifact(rig, id, 'copy', 1, makeCopyDoc(old));
      const out = await call('A5', id, 'check_claims');
      expect(out.ok).toBe(false);
      expect(out.untrusted.content[0].code).toBe('SUPERSEDED_FACT');
    });

    it('sem copy, check_claims diz que não há; copy fora do contrato não é auditada como se valesse', async () => {
      const id = await seedProduct(rig);
      expect(await call('A5', id, 'check_claims')).toMatchObject({ found: false });
      await seedArtifact(rig, id, 'copy', 1, { qualquer: 'coisa' });
      expect(await call('A5', id, 'check_claims')).toMatchObject({ found: true, valid: false });
    });

    it('search_lessons é honesto: nenhuma lição existe antes do M8', async () => {
      const id = await seedProduct(rig);
      const out = await call('A3', id, 'search_lessons', { query: 'hook' });
      expect(out.lessons).toEqual([]);
      expect(out.note).toMatch(/M8/);
    });
  });

  describe('política e conhecimento', () => {
    it('get_active_offers: sem oferta ATIVA não há desconto nem urgência (os exemplos do dono não valem)', async () => {
      const id = await seedProduct(rig);
      const out = await call('A3', id, 'get_active_offers');
      expect(out.offers).toEqual([]);
      expect(out.rule).toMatch(/nenhuma oferta ativa/);
    });

    it('get_active_offers: oferta ACTIVE dentro da janela aparece com as frases de urgência permitidas', async () => {
      const sandbox = sandboxRoot({
        'knowledge/offers/active.yaml': `offers:
  - id: OFF-1
    status: ACTIVE
    label: "Halloween 15% off"
    starts: 2026-10-08T00:00:00-06:00
    ends: 2026-10-31T23:59:59-06:00
    urgency_allowed: ["ends Oct 31"]
  - id: OFF-OLD
    status: ACTIVE
    label: "Old"
    starts: 2026-09-01T00:00:00-06:00
    ends: 2026-09-30T23:59:59-06:00
    urgency_allowed: []
`,
      });
      try {
        const id = await seedProduct(rig);
        const out = await call('A5', id, 'get_active_offers', {}, { root: sandbox.root });
        expect(out.offers).toHaveLength(1);
        expect(out.offers[0]).toMatchObject({ id: 'OFF-1', urgencyAllowed: ['ends Oct 31'] });
        expect(out.now).toBe(NOW.toISOString());
      } finally {
        sandbox.cleanup();
      }
    });

    it('get_returns_policy: política e garantia TODO viram "não definido" e a regra de não citar', async () => {
      const id = await seedProduct(rig);
      const todo = sandboxRoot({
        'knowledge/ops/returns_policy.md': `# Returns
STATUS: TODO(owner)
- Return window: TODO days from delivery
`,
      });
      try {
        const out = await call('A4', id, 'get_returns_policy', {}, { root: todo.root });
        expect(out).toMatchObject({ defined: false, windowDays: null, guaranteeActive: false });
        expect(out.rule).toMatch(/não cite janela/);
        expect(out.guaranteeRule).toMatch(/proibidas/);
      } finally {
        todo.cleanup();
      }
      // O arquivo do repositório tem a política publicada na loja (G-237): 30 dias, sem garantia.
      expect(await call('A4', id, 'get_returns_policy')).toMatchObject({
        defined: true,
        windowDays: 30,
        guaranteeActive: false,
      });

      const sandbox = sandboxRoot({
        'knowledge/ops/returns_policy.md': `# Returns
STATUS: ACTIVE
- Return window: 30 days from delivery
`,
        'knowledge/brand/guarantee.md': `# Guarantee
STATUS: ACTIVE
Text: 30-day satisfaction guarantee.
`,
      });
      try {
        const filled = await call('A4', id, 'get_returns_policy', {}, { root: sandbox.root });
        expect(filled).toMatchObject({ defined: true, windowDays: 30, guaranteeActive: true });
      } finally {
        sandbox.cleanup();
      }
    });

    it('get_category_rules: devolve o arquivo da categoria, ou a lista das que existem', async () => {
      const id = await seedProduct(rig);
      const found = await call('A1', id, 'get_category_rules', { category: 'Home organization' });
      expect(found).toMatchObject({ matched: true, category: 'home-organization' });
      expect(found.text.length).toBeGreaterThan(100);
      const none = await call('A1', id, 'get_category_rules', { category: 'garden tools' });
      expect(none.matched).toBe(false);
      expect(none.available).toEqual(expect.arrayContaining(['home-organization', 'kitchen']));
    });

    it('get_calendar: as fases que valem hoje na data da loja', async () => {
      const id = await seedProduct(rig);
      const out = await call('A3', id, 'get_calendar');
      expect(out.today).toBe('2026-10-11');
      expect(out.currentPhases.map((p: Json) => p.id)).toEqual(['halloween', 'learning']);
      expect(out.milestones.find((m: Json) => m.label === 'Black Friday').date).toBe('2026-11-27');
      const later = await call(
        'A3',
        id,
        'get_calendar',
        {},
        { now: () => new Date('2026-11-27T20:00:00Z') },
      );
      // 27/11: a pré-venda acabou no dia 26; o congelamento e a Black Friday valem.
      expect(later.currentPhases.map((p: Json) => p.id)).toEqual(['freeze', 'black_friday']);
    });
  });

  describe('página', () => {
    const page = assemblePage({
      headline: 'A tidier fridge shelf',
      subheadline: 'Stack, slide and see everything.',
      benefits: [
        { text: 'Holds up to 11 lb (5 kg).' },
        { text: 'Steel body.' },
        { text: 'Four feet.' },
      ],
      specs: [{ label: 'Material', value: 'Powder-coated carbon steel' }],
      shippingLine: 'Shipping details are shown at checkout.',
      returnsLine: 'Returns are covered by the store policy.',
      faq: [
        { q: 'Material?', a: 'Steel.' },
        { q: 'Load?', a: '11 lb.' },
        { q: 'Box?', a: 'One rack.' },
      ],
    });

    it('validate_html: a página montada com os componentes passa; script e imagem de fora, não', async () => {
      const id = await seedProduct(rig);
      const ok = await call('A4', id, 'validate_html', { html: page });
      expect(ok).toMatchObject({ passed: true, changed: false });
      expect(ok.sections).toEqual(
        expect.arrayContaining(['promise', 'benefits', 'specs', 'shipping_returns', 'faq']),
      );

      const bad = await call('A5', id, 'validate_html', {
        html: `${page}<script>alert(1)</script><img src="https://evil.example/x.png" alt="x">`,
      });
      expect(bad.passed).toBe(false);
      expect(bad.changed).toBe(true);
      expect(bad.sanitizedHtml).not.toContain('<script');
      expect(bad.errors.map((e: Json) => e.code)).toEqual(
        expect.arrayContaining(['TAG_NOT_ALLOWED', 'IMAGE_SRC_INVALID']),
      );
    });

    it('ADR-061 · render_page monta a página com o visual aprovado, passa no validador e só aceita imagem do CDN', async () => {
      const id = await seedProduct(rig);
      const content = {
        headline: 'Stop digging through your fridge',
        subheadline: 'A pull-out rack that turns one crowded shelf into two you can see.',
        proof: [
          {
            url: 'https://cdn.shopify.com/s/files/1/a.jpg',
            alt: 'Rack on a shelf',
            caption: 'Shown on a shelf',
            width: 900,
            height: 672,
          },
          { url: 'https://evil.example/b.jpg', alt: 'x', caption: 'y' },
        ],
        benefits: [
          {
            lead: 'See the back',
            text: 'slides out on rails',
            image: {
              url: 'https://cdn.shopify.com/s/files/1/s1.jpg',
              alt: 'Rack sliding out',
              caption: 'Sliding out',
            },
          },
          { text: 'Fits 12 in shelves' },
          { lead: 'Easy clean', text: 'wipes clean' },
        ],
        specs: [{ label: 'Size', value: '12.6 x 4.3 x 3.1 in' }],
        shippingLine: 'Shipping and delivery details are shown at checkout.',
        returnsLine: 'See our returns policy for details.',
        faq: [
          { q: 'Q1?', a: 'A1.' },
          { q: 'Q2?', a: 'A2.' },
          { q: 'Q3?', a: 'A3.' },
        ],
        awareness: 'problem_aware',
      };
      const out = await call('A4', id, 'render_page', content);
      expect(out.passed).toBe(true);
      expect(out.errors).toEqual([]);
      expect(out.html).toContain('class="hf-promise"');
      expect(out.html).toContain('background-color:');
      expect(out.html).toContain('border-radius:');
      expect(out.html).toContain('https://cdn.shopify.com/s/files/1/a.jpg');
      expect(out.html).toContain('https://cdn.shopify.com/s/files/1/s1.jpg'); // a foto do benefício vira reportagem
      expect(out.html).not.toContain('evil.example'); // imagem de fora não entra, e a página continua válida
      expect(out.sections).toEqual([
        'promise',
        'visual_proof',
        'benefits',
        'specs',
        'shipping_returns',
        'faq',
      ]);
      // O validador aceita o que a ferramenta escreve, sem tirar nada.
      expect(validateHtml(out.html, { awareness: 'problem_aware' }).html).toBe(out.html);
      // Só o A4 monta a página.
      await expect(call('A5', id, 'render_page', content)).rejects.toThrow();
    });

    it('list_components e get_theme_spec descrevem a lista fechada', async () => {
      const id = await seedProduct(rig);
      const components = await call('A4', id, 'list_components');
      expect(Object.keys(components.components)).toEqual(
        expect.arrayContaining(['promise', 'benefits', 'faq']),
      );
      expect(components.requiredSections).toContain('shipping_returns');
      const theme = await call('A4', id, 'get_theme_spec');
      expect(theme).toMatchObject({ imageHost: 'cdn.shopify.com', maxBytes: 61_440 });
      expect(theme.allowedTags).not.toHaveProperty('script');
      expect(theme.allowedTags).toHaveProperty('h2');
      // ADR-061: o visual é de código; o agente passa só o conteúdo.
      expect(theme.allowedStyleProperties).toEqual(
        expect.arrayContaining(['color', 'background-color', 'border-radius', 'display']),
      );
      expect(theme.allowedStyleProperties).not.toContain('position');
      // ADR-060: os limites de texto e a checklist do tema (a do repositório nasce toda "unknown": nenhuma lacuna a relatar).
      expect(theme.promise).toContain('2 frases e 35 palavras');
      expect(theme.storefront.items).toHaveLength(9);
      expect(theme.storefront.items.every((i: Json) => i.status === 'unknown')).toBe(true);
      expect(theme.storefront.checked).toBe(false);
    });
  });

  describe('apify_run', () => {
    it('ator ainda TODO(owner): a lacuna é relatada, não preenchida', async () => {
      const id = await seedProduct(rig);
      const out = await call('A2', id, 'apify_run', {
        actor: 'meta_ad_library',
        query: 'fridge rack',
      });
      expect(out).toMatchObject({ ok: false, notConfigured: true });
      expect(out.error).toMatch(/relate a lacuna/);
    });

    it('ator configurado sem conector, e com conector (limite do dono respeitado, saída embrulhada)', async () => {
      const sandbox = sandboxRoot({
        'knowledge/ops/apify-actors.yaml': `actors:
  meta_ad_library:
    id: acme/meta-ads
    max_results_per_run: 50
`,
      });
      try {
        const id = await seedProduct(rig);
        const over = { root: sandbox.root };
        expect(
          await call('A2', id, 'apify_run', { actor: 'meta_ad_library', query: 'rack' }, over),
        ).toMatchObject({ ok: false, unavailable: true });

        const seen: unknown[] = [];
        const apify: ApifyRunner = {
          async run(input) {
            seen.push(input);
            return { items: [{ ad: 'um anúncio' }], costUsdMicros: 1_000 };
          },
        };
        const out = await call(
          'A2',
          id,
          'apify_run',
          { actor: 'meta_ad_library', query: 'rack', maxResults: 400 },
          { ...over, apify },
        );
        expect(out).toMatchObject({ ok: true, count: 1 });
        expect(out.untrusted).toMatchObject({ source: 'apify:meta_ad_library' });
        expect(seen).toEqual([{ actor: 'acme/meta-ads', query: 'rack', maxResults: 50 }]);

        const failing: ApifyRunner = {
          run: async () => {
            throw new Error('limite do Apify');
          },
        };
        expect(
          await call(
            'A2',
            id,
            'apify_run',
            { actor: 'meta_ad_library', query: 'rack' },
            { ...over, apify: failing },
          ),
        ).toMatchObject({ ok: false, error: expect.stringContaining('limite do Apify') });
      } finally {
        sandbox.cleanup();
      }
    });

    it('um ator fora da lista nem existe para o modelo', async () => {
      const id = await seedProduct(rig);
      await expect(
        call('A2', id, 'apify_run', { actor: 'people_search', query: 'john smith' }),
      ).rejects.toBeInstanceOf(ZodError);
    });
  });
});
