// @vitest-environment jsdom
/**
 * Paleta de comandos (§12.4; ADR-039; G-61, G-98; INV-004, INV-015): Cmd/Ctrl+K em qualquer tela, só com o teclado. A paleta nunca
 * decide nada nem fala com a Alfred: "aprovar 214" abre o cartão com a resposta ARMADA, "parar" abre a confirmação do kill switch e
 * "produto <link>" abre o formulário já preenchido. Quem confirma é o dono, na tela que recebe o pedido.
 */
import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/components/palette/CommandPalette';
import { useJarvisStore } from '@/lib/store';
import { mockApi, renderWithQuery, resetStore, stubDialog } from './support';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

beforeEach(() => {
  resetStore();
  stubDialog();
  push.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const dialog = () => screen.getByTestId('palette-dialog') as HTMLDialogElement;
const input = () => screen.findByTestId('palette-input');

async function open() {
  const api = mockApi({}); // a paleta não fala com a Alfred: qualquer chamada falha o teste
  const user = userEvent.setup();
  renderWithQuery(<CommandPalette />);
  await user.click(screen.getByTestId('palette-trigger'));
  await input();
  return { api, user };
}

describe('abrir e fechar', () => {
  it('o botão "Comandos" abre; o campo recebe o foco; antes disso o corpo nem foi carregado', async () => {
    mockApi({});
    const user = userEvent.setup();
    renderWithQuery(<CommandPalette />);
    expect(screen.getByTestId('palette-trigger')).toHaveTextContent('Comandos');
    expect(screen.queryByTestId('palette-input')).toBeNull();

    await user.click(screen.getByTestId('palette-trigger'));
    expect(dialog()).toHaveAttribute('open');
    expect(await input()).toHaveFocus();
  });

  it('Ctrl+K e Cmd+K abrem; o mesmo atalho com a paleta aberta a fecha', async () => {
    mockApi({});
    renderWithQuery(<CommandPalette />);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(dialog()).toHaveAttribute('open');
    await input();
    fireEvent.keyDown(window, { key: 'K', ctrlKey: true });
    expect(dialog()).not.toHaveAttribute('open');

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(dialog()).toHaveAttribute('open');
  });

  it('um `close` atrasado (o Chromium o entrega no quadro seguinte) não esvazia a paleta que já reabriu', async () => {
    mockApi({});
    renderWithQuery(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await input();

    // Executar um comando fecha a paleta; o Ctrl+K seguinte chega antes do evento `close` do fechamento.
    dialog().removeAttribute('open');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    act(() => {
      dialog().dispatchEvent(new Event('close')); // o evento do fechamento anterior, só agora
    });

    expect(dialog()).toHaveAttribute('open');
    expect(await input()).toBeInTheDocument();
  });

  it('com o `close` atrasado, a paleta reaberta também começa limpa (o texto do comando anterior não fica no campo)', async () => {
    const { user } = await open();
    await user.type(await input(), 'parar');

    // O comando fecha a paleta; o dono reabre antes de o `close` do fechamento chegar (o e2e do M4 pegou "pararproduto …").
    dialog().removeAttribute('open');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    act(() => {
      dialog().dispatchEvent(new Event('close'));
    });

    expect(dialog()).toHaveAttribute('open');
    expect(await input()).toHaveValue('');
  });

  it('o atalho só vale com Ctrl ou Cmd e SEM Alt nem Shift (uma letra solta não abre nada)', () => {
    mockApi({});
    renderWithQuery(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k' });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    expect(dialog()).not.toHaveAttribute('open');
  });

  it('reabrir começa limpa (sem o texto da vez anterior)', async () => {
    const { user } = await open();
    await user.type(await input(), 'pipe');
    act(() => dialog().close());
    await user.click(screen.getByTestId('palette-trigger'));
    expect(await input()).toHaveValue('');
  });
});

describe('a lista', () => {
  it('sem texto mostra as telas; o campo é um combobox ligado à lista', async () => {
    await open();
    const field = await input();
    const list = screen.getByTestId('palette-list');
    expect(field).toHaveAttribute('role', 'combobox');
    expect(field).toHaveAttribute('aria-controls', list.id);
    expect(list).toHaveAttribute('role', 'listbox');
    const items = screen.getAllByTestId('palette-item');
    expect(items.map((i) => i.textContent)).toEqual([
      // M12 (ADR-054): a home é o Jarvis; o System Control e o menu Ajustes vêm logo depois, e o Núcleo continua como vista.
      expect.stringContaining('Ir para Jarvis'),
      expect.stringContaining('Ir para System Control'),
      expect.stringContaining('Ir para Ajustes'),
      expect.stringContaining('Ir para Núcleo'),
      expect.stringContaining('Ir para Pipeline'),
      expect.stringContaining('Ir para Descoberta'),
      expect.stringContaining('Ir para Decisões'),
      expect.stringContaining('Ir para Criativos'),
      expect.stringContaining('Ir para Biblioteca'),
      expect.stringContaining('Ir para Configurações'),
      expect.stringContaining('Ir para Novo produto'),
    ]);
    expect(items[0]).toHaveAttribute('aria-selected', 'true');
    expect(field).toHaveAttribute('aria-activedescendant', items[0]?.id);
  });

  it('as setas movem a opção ativa (com volta ao início e ao fim) e Enter abre a tela escolhida', async () => {
    const { user } = await open();
    const field = await input();
    await user.type(field, 'prod'); // Pipeline ("produtos") e Novo produto
    const items = () => screen.getAllByTestId('palette-item');
    expect(items()).toHaveLength(2);

    await user.keyboard('{ArrowDown}');
    expect(items()[1]).toHaveAttribute('aria-selected', 'true');
    expect(field).toHaveAttribute('aria-activedescendant', items()[1]?.id);
    await user.keyboard('{ArrowDown}'); // dá a volta
    expect(items()[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}'); // volta ao fim
    expect(items()[1]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{Enter}');
    expect(push).toHaveBeenCalledExactlyOnceWith('/submit');
    expect(dialog()).not.toHaveAttribute('open');
  });

  it('o mouse também escolhe: passar destaca, clicar executa', async () => {
    const { user } = await open();
    const items = screen.getAllByTestId('palette-item');
    await user.hover(items[6] as HTMLElement);
    expect(items[6]).toHaveAttribute('aria-selected', 'true');
    await user.click(items[6] as HTMLElement);
    expect(push).toHaveBeenCalledExactlyOnceWith('/decisions');
  });

  it('nada com esse nome: diz isso e aponta a ajuda', async () => {
    const { user } = await open();
    await user.type(await input(), 'xyzzy');
    expect(screen.getByTestId('palette-empty')).toHaveTextContent('"ajuda"');
    expect(screen.queryByTestId('palette-list')).toBeNull();
    await user.keyboard('{Enter}'); // sem opção: nada acontece
    expect(push).not.toHaveBeenCalled();
    expect(dialog()).toHaveAttribute('open');
  });

  it('"ajuda" mostra a gramática; digitar de novo volta à lista', async () => {
    const { user } = await open();
    await user.type(await input(), 'ajuda{Enter}');
    expect(screen.getByTestId('palette-help')).toHaveTextContent('aprovar 214');
    expect(screen.getByTestId('palette-help')).toHaveTextContent('o mesmo do WhatsApp');
    expect(dialog()).toHaveAttribute('open');
    await user.type(await input(), '{Backspace}');
    expect(screen.queryByTestId('palette-help')).toBeNull();
  });
});

describe('os comandos NÃO decidem: pedem', () => {
  it('"aprovar 214" arma a resposta e abre o cartão; a paleta não fala com a Alfred', async () => {
    const { user, api } = await open();
    await user.type(await input(), 'aprovar 214');
    expect(screen.getAllByTestId('palette-item')[0]).toHaveTextContent('Aprovar o cartão 214');
    await user.keyboard('{Enter}');

    expect(useJarvisStore.getState().armRequest).toEqual({ code: 214, decision: 'approve' });
    expect(push).toHaveBeenCalledExactlyOnceWith('/decisions/214');
    expect(dialog()).not.toHaveAttribute('open');
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['rejeitar 9', { code: 9, decision: 'reject' }],
    ['adiar #30', { code: 30, decision: 'defer' }],
  ])('"%s" arma %j', async (text, request) => {
    const { user } = await open();
    await user.type(await input(), `${text}{Enter}`);
    expect(useJarvisStore.getState().armRequest).toEqual(request);
  });

  it('"cartao 214" só abre o cartão, sem armar nada', async () => {
    const { user } = await open();
    await user.type(await input(), 'cartao 214{Enter}');
    expect(push).toHaveBeenCalledExactlyOnceWith('/decisions/214');
    expect(useJarvisStore.getState().armRequest).toBeNull();
  });

  it('"parar" pede a confirmação do kill switch no nível 3 e fecha a paleta; nada é enviado', async () => {
    const { user, api } = await open();
    await user.type(await input(), 'parar{Enter}');
    expect(useJarvisStore.getState().killswitchRequest).toMatchObject({ level: 3 });
    expect(push).not.toHaveBeenCalled();
    expect(dialog()).not.toHaveAttribute('open');
    expect(api.calls).toHaveLength(0);
  });

  it('"retomar" só abre o kill switch (sem nível armado)', async () => {
    const { user } = await open();
    await user.type(await input(), 'retomar{Enter}');
    expect(useJarvisStore.getState().killswitchRequest).toMatchObject({ level: null });
  });

  it('"produto <link> notas" preenche o formulário e o abre; nada é enviado', async () => {
    const { user, api } = await open();
    await user.type(await input(), 'produto https://www.loja.example/p/1 pia dupla{Enter}');
    expect(useJarvisStore.getState().submitPrefill).toEqual({
      sourceUrl: 'https://www.loja.example/p/1',
      supplier: 'loja.example',
      notes: 'pia dupla',
    });
    expect(push).toHaveBeenCalledExactlyOnceWith('/submit');
    expect(api.calls).toHaveLength(0);
  });

  it('o que só explica ("Qual cartão?", custos) não faz nada ao dar Enter e deixa corrigir o texto', async () => {
    const { user } = await open();
    await user.type(await input(), '1{Enter}');
    expect(screen.getByTestId('palette-item')).toHaveTextContent('Qual cartão?');
    expect(screen.getByTestId('palette-item')).toHaveAttribute('aria-disabled', 'true');
    expect(dialog()).toHaveAttribute('open');
    expect(useJarvisStore.getState().armRequest).toBeNull();

    await user.clear(await input());
    await user.type(await input(), 'custos{Enter}');
    expect(dialog()).toHaveAttribute('open');
    expect(push).not.toHaveBeenCalled();
  });

  it('Ctrl+Enter e a composição de teclas não executam nada (são do navegador e do teclado)', async () => {
    const { user } = await open();
    await user.type(await input(), 'pipeline');
    fireEvent.keyDown(await input(), { key: 'Enter', ctrlKey: true });
    expect(push).not.toHaveBeenCalled();
  });
});
