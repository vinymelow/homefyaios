// @vitest-environment jsdom
/**
 * A tela E-mail (M7, T-724; AGENTS-MANUAL §14; G-179): o A9 escreve os e-mails dos quatro fluxos e o dono COLA no Klaviyo à mão. A tela só mostra,
 * deixa copiar cada parte e registra que o dono colou; nada é enviado nem criado no Klaviyo daqui (INV-001).
 */
import type { RetentionDraftView } from '@homefy/contracts/retention';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailHome } from '@/components/email/EmailHome';
import { json, mockApi, problem, renderWithQuery, resetStore } from './support';

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const FOOTER =
  "You're receiving this because you signed up.\n{% unsubscribe %}\n{{ organization.full_address }}";

const draft = (over: Partial<RetentionDraftView> = {}): RetentionDraftView => ({
  id: '0197a5c0-0000-7000-8000-0000000000b1',
  flow: 'abandoned_checkout',
  version: 2,
  createdAt: '2026-10-23T12:00:00.000Z',
  flowName: 'Homefy | Abandoned Checkout (EN)',
  trigger: 'Started Checkout and did not order',
  markets: ['US', 'CA', 'GB', 'NZ', 'AU'],
  exclusions: ['Placed an order since the trigger'],
  emails: [
    {
      position: 1,
      name: 'Checkout 1 - Left behind',
      wait_hours: 1,
      send_condition: 'Placed an order',
      subject: 'You left something in your cart',
      preview: 'Your items are saved.',
      body_blocks: [
        { type: 'hero', content: 'Your cart is saved' },
        { type: 'text', content: 'Hi there, you started checking out.' },
        { type: 'button', content: 'Return to checkout' },
        { type: 'footer', content: FOOTER },
      ],
      cta: { label: 'Return to checkout', url_placeholder: '{{ event.extra.checkout_url }}' },
      plain_text: `Hi there.\n\n${FOOTER}`,
    },
  ],
  offerId: null,
  assumptions: ['Confira as variáveis no editor do Klaviyo.'],
  ownerNote: [
    'Checkout abandonado em 3 lembretes.',
    'Dispara 1 h depois.',
    'No Klaviyo: cole os e-mails.',
  ],
  pastedAt: null,
  brief: null,
  klaviyo: null,
  ...over,
});

function setup(drafts: RetentionDraftView[], extra: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    'GET /api/retention/drafts': () => json(200, { drafts }),
    ...extra,
  });
  const user = userEvent.setup();
  const view = renderWithQuery(<EmailHome />);
  return { api, user, ...view };
}

describe('o que a tela mostra', () => {
  it('mostra a campanha e os quatro fluxos; o que ainda não tem rascunho oferece pedir um', async () => {
    setup([draft()]);
    expect(await screen.findByTestId('flow-welcome_early_access')).toBeInTheDocument();
    expect(screen.getByTestId('flow-abandoned_checkout')).toBeInTheDocument();
    expect(screen.getByTestId('flow-post_purchase_review')).toBeInTheDocument();
    expect(screen.getByTestId('flow-winback')).toBeInTheDocument();
    expect(screen.getByTestId('request-winback')).toHaveTextContent('Pedir rascunho');
    expect(screen.getByTestId('request-abandoned_checkout')).toHaveTextContent(
      'Pedir outra versão',
    );
  });

  it('mostra as três linhas para o dono e o resumo do rascunho (versão, mercados, sem oferta)', async () => {
    setup([draft()]);
    const note = await screen.findByTestId('note-abandoned_checkout');
    expect(within(note).getAllByRole('listitem')).toHaveLength(3);
    const card = screen.getByTestId('draft-abandoned_checkout');
    expect(card).toHaveTextContent('Versão 2');
    expect(card).toHaveTextContent('US, CA, GB, NZ, AU');
    expect(card).toHaveTextContent('sem oferta');
    expect(card).toHaveTextContent('Placed an order since the trigger');
  });

  it('o e-mail traz assunto, prévia, corpo (sem o rodapé), botão e texto simples, cada um com copiar', async () => {
    const { user } = setup([draft()]);
    const email = await screen.findByTestId('email-1');
    await user.click(within(email).getByText(/Checkout 1 - Left behind/));
    expect(within(email).getByText('1 h depois do gatilho')).toBeInTheDocument();
    expect(within(email).getByText('You left something in your cart')).toBeInTheDocument();
    // O corpo para colar não leva o rodapé: o Klaviyo põe o dele.
    const body = within(email).getByText(/Hi there, you started checking out\./);
    expect(body.textContent).not.toContain('{% unsubscribe %}');
    expect(within(email).getAllByRole('button', { name: /^Copiar / })).toHaveLength(5);
  });

  it('copiar põe o texto na área de transferência', async () => {
    const { user } = setup([draft()]);
    // O `userEvent.setup()` instala a própria área de transferência: o espião entra DEPOIS dele.
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const email = await screen.findByTestId('email-1');
    await user.click(within(email).getByText(/Checkout 1 - Left behind/));
    await user.click(within(email).getByRole('button', { name: 'Copiar Assunto' }));
    expect(writeText).toHaveBeenCalledWith('You left something in your cart');
  });

  it('sem a área de transferência, seleciona o texto para copiar com Ctrl+C', async () => {
    const { user } = setup([draft()]);
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const email = await screen.findByTestId('email-1');
    await user.click(within(email).getByText(/Checkout 1 - Left behind/));
    await user.click(within(email).getByRole('button', { name: 'Copiar Prévia' }));
    expect(await within(email).findByText('Selecionado: Ctrl+C')).toBeInTheDocument();
  });
});

describe('pedir um rascunho', () => {
  it('envia o fluxo e avisa que o A9 está escrevendo', async () => {
    const { api, user } = setup([draft()], {
      'POST /api/retention/drafts': () =>
        json(202, { requestId: '0197a5c0-0000-7000-8000-0000000000c1', flow: 'winback' }),
    });
    await user.click(await screen.findByTestId('request-winback'));
    expect(await screen.findByTestId('waiting-winback')).toBeInTheDocument();
    expect(api.to('POST /api/retention/drafts')[0]?.body).toEqual({ flow: 'winback' });
  });

  it('com um pedido já esperando (409), mostra o motivo escrito para o dono', async () => {
    const { user } = setup([], {
      'POST /api/retention/drafts': () =>
        problem(409, 'retention.draft_pending', 'Já há um rascunho na fila. Espere ele terminar.'),
    });
    await user.click(await screen.findByTestId('request-winback'));
    expect(await screen.findByTestId('request-error-winback')).toHaveTextContent(
      'Já há um rascunho na fila',
    );
  });
});

describe('colei no Klaviyo', () => {
  it('registra o que o dono fez e passa a mostrar quando', async () => {
    let pasted: string | null = null;
    const { user } = setup([draft()], {
      'GET /api/retention/drafts': () => json(200, { drafts: [draft({ pastedAt: pasted })] }),
      'POST /api/retention/drafts/0197a5c0-0000-7000-8000-0000000000b1/pasted': () => {
        pasted = '2026-10-23T13:00:00.000Z';
        return json(200, {
          draftId: '0197a5c0-0000-7000-8000-0000000000b1',
          pastedAt: '2026-10-23T13:00:00.000Z',
        });
      },
    });
    await user.click(await screen.findByTestId('mark-pasted-abandoned_checkout'));
    await waitFor(() =>
      expect(screen.getByTestId('pasted-abandoned_checkout')).toHaveTextContent(
        'Colado no Klaviyo',
      ),
    );
    expect(screen.queryByTestId('mark-pasted-abandoned_checkout')).not.toBeInTheDocument();
  });
});

describe('campanha (T-729)', () => {
  it('pedir campanha exige o tema e o envia junto', async () => {
    const { api, user } = setup([], {
      'POST /api/retention/drafts': () =>
        json(202, { requestId: '0197a5c0-0000-7000-8000-0000000000c1', flow: 'campaign' }),
    });
    const ask = await screen.findByTestId('request-campaign');
    expect(ask).toHaveTextContent('Pedir campanha');
    expect(ask).toBeDisabled();
    await user.type(screen.getByTestId('campaign-brief'), 'Organizadores de cozinha');
    expect(ask).toBeEnabled();
    await user.click(ask);
    await waitFor(() =>
      expect(api.to('POST /api/retention/drafts')[0]?.body).toEqual({
        flow: 'campaign',
        brief: 'Organizadores de cozinha',
      }),
    );
  });
});

describe('rascunho no Klaviyo (T-730)', () => {
  const ID = '0197a5c0-0000-7000-8000-0000000000b1';
  const PROPOSAL = '0197a5c0-0000-7000-8000-0000000000e1';

  it('sem pedido, oferece criar; o pedido abre o cartão e manda aprovar em Decisões', async () => {
    let requested = false;
    const { api, user } = setup([], {
      'GET /api/retention/drafts': () =>
        json(200, {
          drafts: [
            draft({
              klaviyo: requested
                ? {
                    state: 'awaiting_approval',
                    proposalId: PROPOSAL,
                    campaignId: null,
                    templateIds: [],
                    mode: null,
                    error: null,
                  }
                : null,
            }),
          ],
        }),
      [`POST /api/retention/drafts/${ID}/klaviyo`]: () => {
        requested = true;
        return json(201, { draftId: ID, proposalId: PROPOSAL });
      },
    });
    await user.click(await screen.findByTestId('klaviyo-request-abandoned_checkout'));
    await waitFor(() =>
      expect(screen.getByTestId('klaviyo-abandoned_checkout')).toHaveTextContent(
        'Aprove em Decisões',
      ),
    );
    expect(api.to(`POST /api/retention/drafts/${ID}/klaviyo`)).toHaveLength(1);
  });

  it('criado: diz que é rascunho e que enviar é por lá; sem botão de criar', async () => {
    setup([
      draft({
        flow: 'campaign',
        brief: 'Cozinha',
        klaviyo: {
          state: 'created',
          proposalId: PROPOSAL,
          campaignId: 'C1',
          templateIds: ['T1'],
          mode: 'real',
          error: null,
        },
      }),
    ]);
    const state = await screen.findByTestId('klaviyo-campaign');
    expect(state).toHaveTextContent('Campanha criada no Klaviyo em rascunho');
    expect(screen.getByText('Tema: Cozinha')).toBeInTheDocument();
    expect(screen.queryByTestId('klaviyo-request-campaign')).not.toBeInTheDocument();
  });

  it('falhou: mostra a frase e deixa tentar de novo', async () => {
    setup([
      draft({
        klaviyo: {
          state: 'failed',
          proposalId: PROPOSAL,
          campaignId: null,
          templateIds: [],
          mode: null,
          error: 'O Klaviyo não respondeu agora. Nada foi enviado; peça de novo mais tarde.',
        },
      }),
    ]);
    expect(await screen.findByRole('alert')).toHaveTextContent('O Klaviyo não respondeu agora');
    expect(screen.getByTestId('klaviyo-request-abandoned_checkout')).toHaveTextContent(
      'Tentar de novo no Klaviyo',
    );
  });
});
