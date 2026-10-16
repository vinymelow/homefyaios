// @vitest-environment jsdom
/**
 * Gaveta da conversa com o Alfred (§12.1, §12.4; RECONCILIATION G-90; INV-004, INV-025): só leitura, só busca enquanto aberta, mostra
 * o estado de cada mensagem em palavras, nunca interpreta o texto (é texto puro) e nunca mostra o corpo de quem não é o dono.
 */
import type { MessageView } from '@homefy/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommsDrawer } from '@/components/comms/CommsDrawer';
import { json, mockApi, problem, renderWithQuery, resetStore, stubDialog } from './support';

beforeEach(() => {
  resetStore();
  stubDialog();
});
afterEach(() => vi.unstubAllGlobals());

let seq = 0;
const message = (over: Partial<MessageView> = {}): MessageView => {
  seq += 1;
  return {
    id: `0197a5c0-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    direction: 'out',
    kind: 'card',
    status: 'sent',
    severity: 'normal',
    body: `Mensagem ${seq}`,
    approvalCode: null,
    command: null,
    createdAt: '2026-10-10T12:00:00.000Z',
    scheduledFor: null,
    sentAt: '2026-10-10T12:00:02.000Z',
    handledAt: null,
    attempts: 1,
    ignoredReason: null,
    ...over,
  };
};
const page = (items: MessageView[], nextCursor: string | null = null) => ({ items, nextCursor });

async function open(routes: Parameters<typeof mockApi>[0]) {
  const api = mockApi(routes);
  const user = userEvent.setup();
  const view = renderWithQuery(<CommsDrawer />);
  await user.click(screen.getByTestId('comms-trigger'));
  return { api, user, ...view };
}

describe('abrir a gaveta', () => {
  it('só busca a conversa quando é aberta (e o botão diz o que ela é)', async () => {
    const api = mockApi({ 'GET /api/messages': () => json(200, page([message()])) });
    const user = userEvent.setup();
    renderWithQuery(<CommsDrawer />);

    expect(screen.getByTestId('comms-trigger')).toHaveTextContent('Conversa');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.to('GET /api/messages')).toHaveLength(0);

    await user.click(screen.getByTestId('comms-trigger'));
    expect(screen.getByTestId('comms-drawer')).toHaveAttribute('open');
    expect(await screen.findByTestId('comms-list')).toBeInTheDocument();
    expect(api.to('GET /api/messages')).toHaveLength(1);
  });

  it('enquanto carrega mostra esqueletos; vazia diz o que fazer', async () => {
    mockApi({ 'GET /api/messages': () => new Promise<Response>(() => undefined) });
    const user = userEvent.setup();
    renderWithQuery(<CommsDrawer />);
    await user.click(screen.getByTestId('comms-trigger'));
    expect(await screen.findByTestId('comms-loading')).toHaveAttribute('aria-busy', 'true');
  });

  it('sem nenhuma mensagem: estado vazio', async () => {
    await open({ 'GET /api/messages': () => json(200, page([])) });
    expect(await screen.findByText('Nenhuma mensagem ainda')).toBeInTheDocument();
    expect(screen.queryByTestId('comms-list')).toBeNull();
  });

  it('a Alfred falha: mensagem e "Tentar de novo" que busca outra vez', async () => {
    let attempts = 0;
    const { user } = await open({
      'GET /api/messages': () => {
        attempts += 1;
        return attempts === 1
          ? problem(500, 'internal', 'Não consegui ler a conversa.')
          : json(200, page([message({ body: 'Voltou.' })]));
      },
    });
    expect(await screen.findByText('Não consegui ler a conversa.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Voltou.')).toBeInTheDocument();
  });

  it('fechar a gaveta para de buscar; reabrir mostra de novo', async () => {
    const { user } = await open({ 'GET /api/messages': () => json(200, page([message()])) });
    await screen.findByTestId('comms-list');
    await user.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.getByTestId('comms-drawer')).not.toHaveAttribute('open');
    expect(screen.queryByTestId('comms-list')).toBeNull();
    await user.click(screen.getByTestId('comms-trigger'));
    expect(await screen.findByTestId('comms-list')).toBeInTheDocument();
  });
});

describe('a conversa', () => {
  it('mostra quem falou, o tipo, o texto e o estado de cada mensagem, da mais nova para a mais antiga', async () => {
    await open({
      'GET /api/messages': () =>
        json(
          200,
          page([
            message({ body: 'Cartão #214\nPublicar página', kind: 'card', approvalCode: 214 }),
            message({
              direction: 'in',
              kind: 'command',
              status: 'handled',
              command: 'decide_card',
              body: 'aprovar 214',
              sentAt: null,
            }),
          ]),
        ),
    });
    const items = await screen.findAllByTestId('comms-item');
    expect(items).toHaveLength(2);

    const [card, command] = items as [HTMLElement, HTMLElement];
    expect(card).toHaveAttribute('data-direction', 'out');
    expect(card).toHaveTextContent('Alfred');
    expect(card).toHaveTextContent('Cartão');
    expect(within(card).getByTestId('comms-body').textContent).toBe('Cartão #214\nPublicar página');
    expect(within(card).getByTestId('comms-status')).toHaveTextContent('Enviada em');

    expect(command).toHaveAttribute('data-direction', 'in');
    expect(command).toHaveTextContent('Você');
    expect(command).toHaveTextContent('Comando');
    expect(within(command).getByTestId('comms-status')).toHaveTextContent(
      'Entendida como decisão de cartão',
    );
    expect(screen.getByTestId('comms-list')).toHaveAttribute('aria-live', 'polite');
  });

  it('o corpo é TEXTO PURO: HTML e links na mensagem não viram elementos (INV-004)', async () => {
    const hostile = '<img src=x onerror=alert(1)> <a href="javascript:alert(1)">clique</a>';
    await open({ 'GET /api/messages': () => json(200, page([message({ body: hostile })])) });
    const body = await screen.findByTestId('comms-body');
    expect(body.textContent).toBe(hostile);
    expect(body.querySelector('img, a, script')).toBeNull();
  });

  it('a entrada ignorada vem SEM corpo: a tela diz o motivo e que o texto não foi guardado', async () => {
    await open({
      'GET /api/messages': () =>
        json(
          200,
          page([
            message({
              direction: 'in',
              kind: 'text',
              status: 'ignored',
              body: null,
              ignoredReason: 'not_operator',
              sentAt: null,
            }),
          ]),
        ),
    });
    const item = await screen.findByTestId('comms-item');
    expect(within(item).queryByTestId('comms-body')).toBeNull();
    expect(within(item).getByTestId('comms-nobody')).toHaveTextContent('nem chegou a ser guardado');
    expect(within(item).getByTestId('comms-status')).toHaveTextContent(
      'Ignorada: não veio do seu número',
    );
  });

  it('a cor do estado de atenção vai no ícone, não no texto pequeno (o amarelo tem 3,93:1 no tema claro; o texto precisa de 4,5:1)', async () => {
    await open({
      'GET /api/messages': () =>
        json(
          200,
          page([
            message({
              direction: 'in',
              kind: 'text',
              status: 'ignored',
              body: null,
              ignoredReason: 'group',
              sentAt: null,
            }),
          ]),
        ),
    });
    const status = within(await screen.findByTestId('comms-item')).getByTestId('comms-status');
    expect(status).not.toHaveClass('text-working');
    expect(status).toHaveClass('text-text');
    expect(status.querySelector('svg')).toHaveClass('text-working');
  });

  it('o estado do envio é escrito: na fila (programada), falhou (com tentativas), crítica, não enviada', async () => {
    await open({
      'GET /api/messages': () =>
        json(
          200,
          page([
            message({
              status: 'queued',
              sentAt: null,
              scheduledFor: '2026-10-11T08:30:00.000Z',
              kind: 'briefing',
            }),
            message({
              status: 'failed',
              sentAt: null,
              attempts: 3,
              severity: 'critical',
              kind: 'alert',
            }),
            message({ status: 'skipped', sentAt: null }),
          ]),
        ),
    });
    const [queued, failed, skipped] = (await screen.findAllByTestId('comms-item')) as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(within(queued).getByTestId('comms-status')).toHaveTextContent(
      'Na fila, programada para',
    );
    expect(queued).toHaveTextContent('Briefing');
    expect(within(failed).getByTestId('comms-status')).toHaveTextContent(
      'Falhou depois de 3 tentativas',
    );
    expect(failed).toHaveTextContent('Crítico'); // escrito, não só uma cor
    expect(within(skipped).getByTestId('comms-status')).toHaveTextContent('Não enviada');
  });

  it('a mensagem de um cartão leva ao cartão e fecha a gaveta', async () => {
    const { user } = await open({
      'GET /api/messages': () =>
        json(200, page([message({ kind: 'card', approvalCode: 214, body: 'Cartão #214' })])),
    });
    const link = await screen.findByRole('link', { name: 'Abrir o cartão #214' });
    expect(link).toHaveAttribute('href', '/decisions/214');
    link.addEventListener('click', (event) => event.preventDefault()); // o jsdom não navega
    await user.click(link);
    expect(screen.getByTestId('comms-drawer')).not.toHaveAttribute('open');
  });

  it('só leitura: não há campo, botão de enviar nem de responder', async () => {
    await open({ 'GET /api/messages': () => json(200, page([message()])) });
    await screen.findByTestId('comms-list');
    const drawer = screen.getByTestId('comms-drawer');
    expect(drawer.querySelector('textarea, input, form')).toBeNull();
    expect(within(drawer).queryByRole('button', { name: /enviar|responder/i })).toBeNull();
    expect(drawer).toHaveTextContent('Só leitura');
  });
});

describe('mensagens mais antigas e tempo real', () => {
  it('"Carregar mensagens mais antigas" pede a próxima página pelo cursor e acrescenta; no fim, avisa', async () => {
    const cursor = '2026-10-10T11:00:00.123456Z_0197a5c0-0000-7000-8000-0000000000aa';
    const { user, api } = await open({
      'GET /api/messages': (call) =>
        call.url.includes('cursor=')
          ? json(200, page([message({ body: 'A mais antiga' })]))
          : json(200, page([message({ body: 'A mais nova' })], cursor)),
    });
    await screen.findByText('A mais nova');
    expect(screen.queryByTestId('comms-end')).toBeNull();

    await user.click(screen.getByTestId('comms-more'));
    expect(await screen.findByText('A mais antiga')).toBeInTheDocument();
    expect(api.calls.at(-1)?.url).toBe(`/api/messages?cursor=${encodeURIComponent(cursor)}`);
    expect(screen.getAllByTestId('comms-item')).toHaveLength(2);
    expect(screen.queryByTestId('comms-more')).toBeNull();
    expect(screen.getByTestId('comms-end')).toHaveTextContent('Não há mensagens mais antigas');
  });

  it('as mais antigas falham: avisa, mantém o que já tinha e deixa tentar de novo', async () => {
    const cursor = '2026-10-10T11:00:00.123456Z_0197a5c0-0000-7000-8000-0000000000aa';
    let older = 0;
    const { user } = await open({
      'GET /api/messages': (call) => {
        if (!call.url.includes('cursor='))
          return json(200, page([message({ body: 'A mais nova' })], cursor));
        older += 1;
        return older === 1
          ? problem(500, 'internal', 'falhou')
          : json(200, page([message({ body: 'A mais antiga' })]));
      },
    });
    await screen.findByText('A mais nova');
    await user.click(screen.getByTestId('comms-more'));
    expect(await screen.findByText(/Não consegui carregar as mais antigas/)).toBeInTheDocument();
    expect(screen.getByText('A mais nova')).toBeInTheDocument();
    await user.click(screen.getByTestId('comms-more'));
    expect(await screen.findByText('A mais antiga')).toBeInTheDocument();
  });

  it('uma mensagem nova chega (o SSE invalida ["messages"]): aparece sem recarregar', async () => {
    let items = [message({ body: 'Primeira' })];
    const { client } = await open({ 'GET /api/messages': () => json(200, page(items)) });
    await screen.findByText('Primeira');

    items = [
      message({
        body: 'Chegou agora',
        direction: 'in',
        status: 'received',
        kind: 'command',
        sentAt: null,
      }),
      ...items,
    ];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['messages'] });
    });
    await waitFor(() => expect(screen.getAllByTestId('comms-item')).toHaveLength(2));
    expect(screen.getAllByTestId('comms-item')[0]).toHaveTextContent('Chegou agora');
  });
});
