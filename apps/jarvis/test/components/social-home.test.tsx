// @vitest-environment jsdom
/**
 * A tela Social (M15; ADR-073; T-1609): os posts ligados, os comentários que bateram, as DMs enviadas e puladas com o motivo, as DMs de hoje
 * contra o teto, e o "Ligar post" que abre o cartão `social.link_post`. Nada é enviado daqui (INV-001): só pedidos à API.
 */
import type { SocialPostView } from '@homefy/contracts/social';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SocialHome } from '@/components/social/SocialHome';
import { json, mockApi, problem, productSummary, renderWithQuery, resetStore } from './support';

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const LINK_A = '0197a5c0-0000-7000-8000-00000000a001';
const LINK_B = '0197a5c0-0000-7000-8000-00000000a002';
const PROPOSAL = '0197a5c0-0000-7000-8000-00000000c001';

const post = (over: Partial<SocialPostView> = {}): SocialPostView => ({
  linkId: LINK_A,
  platform: 'instagram',
  postId: '17895695668004550',
  productId: '0197a5c0-0000-7000-8000-00000000b001',
  productTitle: 'Browfy Brow Pen',
  link: 'https://homefyshop.online/products/browfy?utm_source=instagram&utm_medium=organic&utm_campaign=reels_i_want&utm_content=browfy_001',
  linkedAt: '2026-12-20T10:00:00.000Z',
  unlinkedAt: null,
  matched: 12,
  sent: 9,
  skipped: 3,
  skippedBy: { too_old: 2, daily_cap: 1 },
  ...over,
});

function setup(
  body: { posts: SocialPostView[]; sentToday?: number; dailyCap?: number },
  extra: Parameters<typeof mockApi>[0] = {},
) {
  const api = mockApi({
    'GET /api/social/posts': () =>
      json(200, { sentToday: 9, dailyCap: 200, ...body, posts: body.posts }),
    ...extra,
  });
  const user = userEvent.setup();
  const view = renderWithQuery(<SocialHome />);
  return { api, user, ...view };
}

describe('o que a tela mostra', () => {
  it('cada post ligado com os números e os motivos das puladas, em português', async () => {
    setup({
      posts: [
        post(),
        post({
          linkId: LINK_B,
          platform: 'facebook',
          postId: '1234567890_9876543210',
          productTitle: 'Curlify Wand',
          unlinkedAt: '2026-12-20T12:00:00.000Z',
          matched: 1,
          sent: 1,
          skipped: 0,
          skippedBy: {},
        }),
      ],
    });

    const first = await screen.findByTestId(`post-${LINK_A}`);
    expect(within(first).getByRole('heading', { name: 'Browfy Brow Pen' })).toBeInTheDocument();
    expect(first).toHaveTextContent('Instagram · post 17895695668004550');
    expect(screen.getByTestId(`matched-${LINK_A}`)).toHaveTextContent('12');
    expect(screen.getByTestId(`sent-${LINK_A}`)).toHaveTextContent('9');
    expect(screen.getByTestId(`skipped-${LINK_A}`)).toHaveTextContent('3');
    const reasons = screen.getByTestId(`reasons-${LINK_A}`);
    expect(reasons).toHaveTextContent('comentário antigo demais2');
    expect(reasons).toHaveTextContent('teto do dia atingido1');
    expect(first).toHaveTextContent('utm_content=browfy_001');
    expect(screen.getByTestId(`post-state-${LINK_A}`)).toHaveTextContent('Ativo');

    const second = screen.getByTestId(`post-${LINK_B}`);
    expect(screen.getByTestId(`post-state-${LINK_B}`)).toHaveTextContent('Desligado');
    expect(second).toHaveTextContent('desligado em');
    expect(screen.queryByTestId(`reasons-${LINK_B}`)).toBeNull();
    // Desligado não oferece desligar de novo.
    expect(screen.queryByTestId(`unlink-${LINK_B}`)).toBeNull();

    // Nenhum código em inglês para o dono.
    const text = document.body.textContent ?? '';
    for (const code of [
      'too_old',
      'daily_cap',
      'no_link',
      'meta_rejected',
      'instagram',
      'facebook',
    ]) {
      expect(text).not.toContain(code === 'instagram' || code === 'facebook' ? ` ${code} ` : code);
    }
  });

  it('as DMs de hoje contra o teto; no teto, avisa que as próximas ficam puladas', async () => {
    setup({ posts: [], sentToday: 200, dailyCap: 200 });
    const today = await screen.findByTestId('social-today');
    expect(today).toHaveTextContent('200 de 200');
    expect(within(today).getByRole('meter', { name: 'DMs hoje' })).toHaveAttribute(
      'aria-valuenow',
      '200',
    );
    expect(screen.getByTestId('social-cap-reached')).toHaveTextContent('Teto do dia atingido');
  });

  it('abaixo do teto não avisa; sem posts, diz o que fazer', async () => {
    setup({ posts: [], sentToday: 3, dailyCap: 200 });
    expect(await screen.findByTestId('social-today')).toHaveTextContent('3 de 200');
    expect(screen.queryByTestId('social-cap-reached')).toBeNull();
    expect(screen.getByText('Nenhum post ligado ainda')).toBeInTheDocument();
  });

  it('se a API falha, mostra o erro e deixa tentar de novo', async () => {
    mockApi({ 'GET /api/social/posts': () => problem(503, 'db.unavailable', 'Banco fora do ar.') });
    renderWithQuery(<SocialHome />);
    expect(await screen.findByText('Banco fora do ar.')).toBeInTheDocument();
  });
});

describe('Ligar post', () => {
  const active = productSummary({ title: 'Browfy Brow Pen' });
  const draft = productSummary({ title: 'Browfy Rascunho', shopifyStatus: 'DRAFT' });

  it('Instagram: o dono cola o id mesmo com o link do Reel, escolhe um produto ativo e o cartão abre', async () => {
    const { api, user } = setup(
      { posts: [] },
      {
        'GET /api/products': () => json(200, { items: [active, draft], nextCursor: null }),
        'POST /api/social/links': () => json(201, { proposalId: PROPOSAL }),
      },
    );
    await screen.findByTestId('social-today');
    const submit = screen.getByTestId('link-submit');
    expect(submit).toBeDisabled();

    await user.type(screen.getByTestId('post-link'), 'https://www.instagram.com/reel/C9xYz/');
    expect(screen.getByRole('radio', { name: 'Instagram' })).toBeChecked();
    // G-243: o link do Reel basta; colar o id continua valendo e manda no pedido.
    expect(screen.getByTestId('post-code-hint')).toHaveTextContent('Reel C9xYz');
    expect(screen.queryByTestId('post-id-hint')).toBeNull();

    await user.type(screen.getByTestId('post-id'), '17895695668004550');
    expect(screen.queryByTestId('post-code-hint')).toBeNull();
    await user.type(screen.getByTestId('product-search'), 'brow');
    // Só o produto ativo aparece: o rascunho seria recusado pela API (409).
    expect(await screen.findByTestId(`pick-${active.id}`)).toHaveTextContent('Browfy Brow Pen');
    expect(screen.queryByTestId(`pick-${draft.id}`)).toBeNull();
    // A busca espera o dono parar de digitar: um pedido só, com o texto inteiro.
    expect(api.to('GET /api/products')).toHaveLength(1);
    expect(api.to('GET /api/products')[0]?.url).toContain('q=brow');
    await user.click(screen.getByTestId(`pick-${active.id}`));
    expect(screen.getByTestId('product-picked')).toHaveTextContent('Browfy Brow Pen');

    await user.type(screen.getByTestId('utm-content'), 'browfy_001');
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() => expect(api.to('POST /api/social/links')).toHaveLength(1));
    expect(api.to('POST /api/social/links')[0]?.body).toEqual({
      platform: 'instagram',
      postId: '17895695668004550',
      shortcode: null,
      productId: active.id,
      utmContent: 'browfy_001',
      postUrl: 'https://www.instagram.com/reel/C9xYz/',
    });
    const sent = await screen.findByTestId('link-sent');
    expect(sent).toHaveTextContent('Cartão aberto.');
    expect(within(sent).getByRole('link', { name: 'Aprove em Decisões' })).toHaveAttribute(
      'href',
      '/decisions',
    );
    // O formulário volta vazio para o próximo post.
    expect(screen.getByTestId('post-id')).toHaveValue('');
    expect(screen.getByTestId('product-search')).toHaveValue('');
  });

  it('Instagram só com o link do Reel: o pedido leva o código e o Alfred acha o id ao aprovar (G-243)', async () => {
    const { api, user } = setup(
      { posts: [] },
      {
        'GET /api/products': () => json(200, { items: [active], nextCursor: null }),
        'POST /api/social/links': () => json(201, { proposalId: PROPOSAL }),
      },
    );
    await screen.findByTestId('social-today');
    await user.type(
      screen.getByTestId('post-link'),
      'https://www.instagram.com/reel/C9xYz_AbCdE/?igsh=abc',
    );
    expect(screen.getByTestId('post-code-hint')).toHaveTextContent(
      'Reel C9xYz_AbCdE: o Alfred acha o id quando você aprovar.',
    );
    expect(screen.getByTestId('post-id')).toHaveValue('');
    await user.type(screen.getByTestId('product-search'), 'br');
    await user.click(await screen.findByTestId(`pick-${active.id}`));
    expect(screen.getByTestId('link-submit')).toBeEnabled();
    await user.click(screen.getByTestId('link-submit'));

    await waitFor(() => expect(api.to('POST /api/social/links')).toHaveLength(1));
    expect(api.to('POST /api/social/links')[0]?.body).toMatchObject({
      platform: 'instagram',
      postId: null,
      shortcode: 'C9xYz_AbCdE',
      productId: active.id,
    });
    expect(await screen.findByTestId('link-sent')).toHaveTextContent('Cartão aberto.');
  });

  it('Instagram sem código no link (perfil): o dono precisa colar o id', async () => {
    const { user } = setup({ posts: [] }, {});
    await screen.findByTestId('social-today');
    await user.type(screen.getByTestId('post-link'), 'https://www.instagram.com/homefy/');
    expect(screen.getByRole('radio', { name: 'Instagram' })).toBeChecked();
    expect(screen.getByTestId('post-id-hint')).toHaveTextContent('Este link não traz o id');
    expect(screen.queryByTestId('post-code-hint')).toBeNull();
    expect(screen.getByTestId('link-submit')).toBeDisabled();
  });

  it('Facebook: o id e a plataforma saem do link; sem código, a UTM fica com a API', async () => {
    const { api, user } = setup(
      { posts: [] },
      {
        'GET /api/products': () => json(200, { items: [active], nextCursor: null }),
        'POST /api/social/links': () => json(201, { proposalId: PROPOSAL }),
      },
    );
    await screen.findByTestId('social-today');
    await user.type(
      screen.getByTestId('post-link'),
      'https://www.facebook.com/homefy/posts/1234567890123',
    );
    expect(screen.getByRole('radio', { name: 'Facebook' })).toBeChecked();
    expect(screen.getByTestId('post-id')).toHaveValue('1234567890123');
    expect(screen.queryByTestId('post-id-hint')).toBeNull();
    await user.type(screen.getByTestId('product-search'), 'br');
    await user.click(await screen.findByTestId(`pick-${active.id}`));
    await user.click(screen.getByTestId('link-submit'));

    await waitFor(() => expect(api.to('POST /api/social/links')).toHaveLength(1));
    expect(api.to('POST /api/social/links')[0]?.body).toMatchObject({
      platform: 'facebook',
      postId: '1234567890123',
      utmContent: null,
      postUrl: 'https://www.facebook.com/homefy/posts/1234567890123',
    });
  });

  it('id com letras ou código fora do formato não deixam enviar, e dizem por quê', async () => {
    const { user } = setup(
      { posts: [] },
      { 'GET /api/products': () => json(200, { items: [active], nextCursor: null }) },
    );
    await screen.findByTestId('social-today');
    await user.type(screen.getByTestId('product-search'), 'br');
    await user.click(await screen.findByTestId(`pick-${active.id}`));
    await user.type(screen.getByTestId('post-id'), 'C9xYz');
    expect(screen.getByText('O id tem só números.')).toBeInTheDocument();
    expect(screen.getByTestId('link-submit')).toBeDisabled();

    await user.clear(screen.getByTestId('post-id'));
    await user.type(screen.getByTestId('post-id'), '123');
    await user.type(screen.getByTestId('utm-content'), 'Browfy-1');
    expect(screen.getByText(/Só letras minúsculas/)).toBeInTheDocument();
    expect(screen.getByTestId('link-submit')).toBeDisabled();
  });

  it('a recusa da API aparece em português (post já ligado)', async () => {
    const { user } = setup(
      { posts: [] },
      {
        'GET /api/products': () => json(200, { items: [active], nextCursor: null }),
        'POST /api/social/links': () =>
          problem(409, 'social.post_already_linked', 'Este post já está ligado a um produto.'),
      },
    );
    await screen.findByTestId('social-today');
    await user.type(screen.getByTestId('post-id'), '123');
    await user.type(screen.getByTestId('product-search'), 'br');
    await user.click(await screen.findByTestId(`pick-${active.id}`));
    await user.click(screen.getByTestId('link-submit'));
    expect(await screen.findByTestId('link-error')).toHaveTextContent(
      'Este post já está ligado a um produto.',
    );
    expect(screen.queryByTestId('link-sent')).toBeNull();
  });

  it('sem produto ativo com o nome, diz isso', async () => {
    const { user } = setup(
      { posts: [] },
      { 'GET /api/products': () => json(200, { items: [draft], nextCursor: null }) },
    );
    await screen.findByTestId('social-today');
    await user.type(screen.getByTestId('product-search'), 'rascunho');
    expect(await screen.findByTestId('product-none')).toHaveTextContent(
      'Nenhum produto ativo na loja com esse nome.',
    );
  });
});

describe('Desligar', () => {
  it('pede o desligamento do post ativo e avisa que sai em instantes', async () => {
    const { api, user } = setup(
      { posts: [post()] },
      {
        [`POST /api/social/links/${LINK_A}/unlink`]: () => json(201, { proposalId: PROPOSAL }),
      },
    );
    await user.click(await screen.findByTestId(`unlink-${LINK_A}`));
    await waitFor(() => expect(api.to(`POST /api/social/links/${LINK_A}/unlink`)).toHaveLength(1));
    expect(await screen.findByTestId(`unlink-sent-${LINK_A}`)).toHaveTextContent(
      'o post é desligado em instantes',
    );
    expect(screen.queryByTestId(`unlink-${LINK_A}`)).toBeNull();
  });
});
