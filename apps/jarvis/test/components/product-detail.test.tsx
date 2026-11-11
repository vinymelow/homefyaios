// @vitest-environment jsdom
/** O detalhe do produto (§13.2): o espelho da Shopify, as pendências em texto, as variantes e a linha do tempo do Ledger. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductDetailView } from '@/components/pipeline/ProductDetailView';
import { useJarvisStore } from '@/lib/store';
import {
  json,
  ledgerEvent,
  mockApi,
  problem,
  productDetail,
  renderWithQuery,
  resetStore,
} from './support';

beforeEach(resetStore);
afterEach(() => vi.unstubAllGlobals());

const ID = '0197a5c0-0000-7000-8000-000000000abc';
const serve = (detail = productDetail({ id: ID })) =>
  mockApi({ [`GET /api/products/${ID}`]: () => json(200, detail) });

describe('detalhe do produto', () => {
  it('carregando: esqueleto', () => {
    mockApi({ [`GET /api/products/${ID}`]: () => new Promise<Response>(() => undefined) });
    renderWithQuery(<ProductDetailView id={ID} />);
    expect(screen.getByTestId('detail-loading')).toBeInTheDocument();
  });

  it('mostra o título, o estágio, a coluna e a situação na Shopify', async () => {
    serve(
      productDetail({
        id: ID,
        title: 'Escorredor dobrável',
        stage: 'INTAKE',
        macroStage: 'ENTRY',
        shopifyStatus: 'DRAFT',
      }),
    );
    renderWithQuery(<ProductDetailView id={ID} />);

    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Escorredor dobrável');
    expect(screen.getByTestId('stage-badge')).toHaveTextContent('Triagem');
    expect(screen.getByText('Coluna: Entrada')).toBeInTheDocument();
    // ADR-059: o rascunho diz ao dono o que importa (clientes não veem).
    expect(screen.getByText('Rascunho na loja. Clientes ainda não veem.')).toBeInTheDocument();
  });

  it('as pendências vêm em texto, com o que cada uma quer dizer (sem HTML, sem custo…)', async () => {
    serve(
      productDetail({
        id: ID,
        hasHtml: false,
        hasText: false,
        flags: ['no_html', 'no_text', 'no_cost', 'no_supplier'],
      }),
    );
    renderWithQuery(<ProductDetailView id={ID} />);

    const flags = await screen.findByTestId('detail-flags');
    const items = within(flags).getAllByRole('listitem');
    expect(items.map((i) => i.getAttribute('data-flag'))).toEqual([
      'no_html',
      'no_text',
      'no_cost',
      'no_supplier',
    ]);
    expect(items[0]).toHaveTextContent('Sem HTML.');
    expect(items[0]).toHaveTextContent('não tem HTML');
    expect(items[2]).toHaveTextContent('não entra em teste de anúncios');
  });

  it('sem pendência de página: diz que não há (e custo/fornecedor ficam em "seus dados")', async () => {
    serve(productDetail({ id: ID, flags: [] }));
    renderWithQuery(<ProductDetailView id={ID} />);
    expect(await screen.findByText('Nenhuma pendência.')).toBeInTheDocument();
  });

  it('o espelho da Shopify: preço em dólar, tags, datas, instantâneos; o que é seu fica em "—" até você preencher', async () => {
    serve(
      productDetail({
        id: ID,
        priceCents: 24999,
        tags: ['a', 'b'],
        snapshots: { count: 3, lastAt: '2026-10-10T12:00:00.000Z' },
      }),
    );
    renderWithQuery(<ProductDetailView id={ID} />);

    const shopify = await screen.findByRole('region', { name: 'Na Shopify' });
    expect(shopify).toHaveTextContent('US$ 249,99');
    expect(shopify).toHaveTextContent('a, b');
    expect(shopify).toHaveTextContent('3 (o último em');
    const mine = screen.getByRole('region', { name: 'Seus dados do produto' });
    expect(mine).toHaveTextContent('Custo unitário—');
    expect(mine).toHaveTextContent('nunca os preenche');
  });

  it('a tabela de variantes: SKU, preço em dólar e estoque; sem SKU vira "—"', async () => {
    serve(
      productDetail({
        id: ID,
        variants: [
          {
            gid: 'gid://shopify/ProductVariant/1',
            sku: 'SMP-1',
            title: 'Azul',
            priceCents: 1999,
            inventoryQty: 5,
          },
          {
            gid: 'gid://shopify/ProductVariant/2',
            sku: null,
            title: 'Vermelho',
            priceCents: 2199,
            inventoryQty: null,
          },
        ],
      }),
    );
    renderWithQuery(<ProductDetailView id={ID} />);

    const table = await screen.findByTestId('detail-variants');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('SMP-1');
    expect(rows[0]).toHaveTextContent('Azul');
    expect(rows[0]).toHaveTextContent('US$ 19,99');
    expect(rows[1]).toHaveTextContent('—');
    expect(rows[1]).toHaveTextContent('US$ 21,99');
  });

  it('a linha do tempo mostra os eventos do Ledger em português, do mais novo para o mais antigo', async () => {
    const subject = { type: 'product', id: ID };
    serve(
      productDetail({
        id: ID,
        timeline: [
          ledgerEvent(9, 'shopify.product.updated', {
            actor: 'shopify',
            subject: { type: 'product', id: 'gid://shopify/Product/8100000000008' },
          }),
          ledgerEvent(3, 'product.stage.changed', {
            subject,
            payload: {
              from: null,
              to: 'INTAKE',
              reason: 'importado da Shopify (ativo, sem página em HTML)',
            },
          }),
        ],
      }),
    );
    renderWithQuery(<ProductDetailView id={ID} />);

    const items = within(await screen.findByTestId('detail-timeline')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Shopify: produto atualizado (#8100000000008)');
    expect(items[0]).toHaveTextContent('Shopify');
    expect(items[1]).toHaveTextContent('Produto novo no pipeline (Triagem): importado da Shopify');
    expect(items[1]).toHaveTextContent('Sistema');
  });

  it('timeline vazia: avisa', async () => {
    serve(productDetail({ id: ID, timeline: [] }));
    renderWithQuery(<ProductDetailView id={ID} />);
    expect(await screen.findByText(/Nada registrado no Ledger/)).toBeInTheDocument();
  });

  it('produto removido da Shopify: aviso claro de que a linha é mantida', async () => {
    serve(productDetail({ id: ID, removed: true, flags: ['removed', 'no_cost', 'no_supplier'] }));
    renderWithQuery(<ProductDetailView id={ID} />);
    expect(await screen.findByTestId('detail-removed')).toHaveTextContent(
      'Não existe mais na Shopify',
    );
    // "removido" é avisado no topo, não repetido como pendência de trabalho.
    expect(
      within(screen.getByTestId('detail-flags')).queryByText(/Removido da Shopify\./),
    ).toBeNull();
  });

  it('404: estado vazio que manda voltar ao Pipeline', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () =>
        problem(404, 'product.not_found', 'produto não encontrado'),
    });
    renderWithQuery(<ProductDetailView id={ID} />);
    expect(await screen.findByText('Produto não encontrado')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Pipeline/ })).toHaveAttribute('href', '/pipeline');
  });

  it('erro: mensagem e "tentar de novo"', async () => {
    let fail = true;
    mockApi({
      [`GET /api/products/${ID}`]: () =>
        fail
          ? problem(500, 'internal', 'Falhou ao ler o produto.')
          : json(200, productDetail({ id: ID, title: 'Voltou' })),
    });
    renderWithQuery(<ProductDetailView id={ID} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Falhou ao ler o produto.');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Voltou');
  });

  it('dados atrasados: a faixa aparece', async () => {
    serve();
    renderWithQuery(<ProductDetailView id={ID} />);
    await screen.findByTestId('detail-title');
    useJarvisStore.setState({ connection: 'stale' });
    expect(await screen.findByTestId('stale-banner')).toBeInTheDocument();
  });
});
