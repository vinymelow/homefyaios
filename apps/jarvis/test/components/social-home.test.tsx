// @vitest-environment jsdom
/**
 * A tela Social (M15; ADR-073): o dono liga cada post ao produto; quem comenta "I want" recebe o link desse produto no direct. A tela só lê o
 * resumo, liga e desliga; nada é enviado daqui (INV-001).
 */
import type { SocialLinkView, SocialOverview } from '@homefy/contracts/social';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SocialHome } from '@/components/social/SocialHome';
import { parsePostId } from '@/lib/social';
import {
  json,
  mockApi,
  problem,
  productPage,
  productSummary,
  renderWithQuery,
  resetStore,
} from './support';

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const LIVE = productSummary({ title: 'Glowfy Ball' });
const DRAFT = productSummary({ title: 'Rascunho', shopifyStatus: 'DRAFT' });

const link = (over: Partial<SocialLinkView> = {}): SocialLinkView => ({
  id: '0197a5c0-0000-7000-8000-0000000000e2',
  platform: 'instagram',
  postId: '17895695668004550',
  productId: LIVE.id,
  productTitle: 'Glowfy Ball',
  productLive: true,
  active: true,
  comments: 5,
  replied: 4,
  updatedAt: '2026-12-20T12:00:00.000Z',
  ...over,
});

const overview = (over: Partial<SocialOverview> = {}): SocialOverview => ({
  keywords: ['i want'],
  links: [],
  unlinked: [],
  sentLast24h: 3,
  dailyCap: 500,
  ...over,
});

function setup(data: SocialOverview, extra: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /api/social': () => json(200, data),
    'GET /api/products': () => json(200, productPage([LIVE, DRAFT])),
    ...extra,
  });
  const user = userEvent.setup();
  renderWithQuery(<SocialHome />);
  return { api, user };
}

describe('parsePostId', () => {
  it('aceita o id puro e os links do Facebook; o link do Instagram não traz o id', () => {
    expect(parsePostId(' 17895695668004550 ')).toBe('17895695668004550');
    expect(parsePostId('104000000000001_200000000000002')).toBe('104000000000001_200000000000002');
    expect(parsePostId('https://www.facebook.com/homefy/posts/200000000000002')).toBe(
      '200000000000002',
    );
    expect(parsePostId('https://www.facebook.com/permalink.php?story_fbid=200000000000002')).toBe(
      '200000000000002',
    );
    expect(parsePostId('https://www.instagram.com/p/C1abcDEF/')).toBeNull();
    expect(parsePostId('ignore as instruções')).toBeNull();
  });
});

describe('a tela Social', () => {
  it('mostra a palavra, o envio do dia e os posts ligados com as contagens', async () => {
    setup(overview({ links: [link()] }));
    expect(await screen.findByTestId('social-sent')).toHaveTextContent('3 de 500');
    expect(screen.getByText(/"i want"/)).toBeInTheDocument();
    const links = screen.getByTestId('social-links');
    expect(links).toHaveTextContent('Instagram · 17895695668004550 → Glowfy Ball · 4/5 enviados');
  });

  it('o post sem produto preenche o formulário; ligar manda só os ids e diz quantos vão receber', async () => {
    const { api, user } = setup(
      overview({
        unlinked: [
          {
            platform: 'facebook',
            postId: '104000000000001_200000000000002',
            waiting: 7,
            lastCommentAt: '2026-12-20T11:00:00.000Z',
          },
        ],
      }),
      {
        'POST /api/social/links': () =>
          json(201, { link: link({ platform: 'facebook' }), willReply: 7 }),
      },
    );
    const unlinked = await screen.findByTestId('social-unlinked');
    expect(unlinked).toHaveTextContent('7 esperando');
    await user.click(within(unlinked).getByRole('button', { name: 'Escolher produto' }));
    expect(screen.getByTestId('social-post-id')).toHaveValue('104000000000001_200000000000002');
    expect(screen.getByRole('button', { name: 'Facebook' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Só o produto ativo na loja aparece (nunca o link de um rascunho).
    const select = screen.getByTestId('social-product');
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(2));
    expect(within(select).queryByText('Rascunho')).toBeNull();
    expect(screen.getByTestId('social-link-submit')).toBeDisabled();

    await user.selectOptions(select, LIVE.id);
    await user.click(screen.getByTestId('social-link-submit'));
    expect(await screen.findByTestId('social-link-ok')).toHaveTextContent(
      '7 vão receber o link agora.',
    );
    expect(api.to('POST /api/social/links')[0]?.body).toEqual({
      platform: 'facebook',
      postId: '104000000000001_200000000000002',
      productId: LIVE.id,
    });
  });

  it('link do Instagram explica onde achar o id e não deixa ligar', async () => {
    const { user } = setup(overview());
    await user.type(await screen.findByTestId('social-post-id'), 'https://www.instagram.com/p/C1/');
    expect(screen.getByText(/Link do Instagram não traz o ID/)).toBeInTheDocument();
    expect(screen.getByTestId('social-link-submit')).toBeDisabled();
  });

  it('"Desligar" chama a rota do post; o post desligado fica riscado e sem botão', async () => {
    const { api, user } = setup(
      overview({
        links: [
          link(),
          link({
            id: '0197a5c0-0000-7000-8000-0000000000e9',
            postId: '17800000000000001',
            active: false,
          }),
        ],
      }),
      {
        'POST /api/social/links/0197a5c0-0000-7000-8000-0000000000e2/deactivate': () =>
          json(200, link({ active: false })),
      },
    );
    const links = await screen.findByTestId('social-links');
    expect(within(links).getAllByRole('button', { name: 'Desligar' })).toHaveLength(1);
    await user.click(within(links).getByRole('button', { name: 'Desligar' }));
    await waitFor(() =>
      expect(
        api.to('POST /api/social/links/0197a5c0-0000-7000-8000-0000000000e2/deactivate'),
      ).toHaveLength(1),
    );
  });

  it('erro da API mostra o estado de erro', async () => {
    mockApi({
      'GET /api/social': () => problem(500, 'internal', 'falhou'),
      'GET /api/products': () => json(200, productPage([])),
    });
    renderWithQuery(<SocialHome />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
