// @vitest-environment jsdom
/**
 * "Pedir criativos" (§13.5, T-511): o diálogo diz a verdade ANTES do pedido. O que a rodada faz, o pior caso de custo (inteiros,
 * para cima, INV-010), quais provedores têm a licença comercial confirmada (P3: sem ela nada é gerado, então nem se escolhe) e se os
 * três tetos estão definidos (P8). Pedir é um PEDIDO: a Alfred confere de novo e o dono lê o motivo em português.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestCreativesDialog } from '@/components/creatives/RequestCreativesDialog';
import { useJarvisStore } from '@/lib/store';
import {
  creativesOptions,
  json,
  limits,
  mockApi,
  problem,
  renderWithQuery,
  resetStore,
  stubDialog,
} from './support';

beforeEach(() => {
  resetStore();
  stubDialog();
});
afterEach(() => vi.unstubAllGlobals());

const PRODUCT = '0197a5c0-0000-7000-8000-0000000000b1';
const ALL_CAPS = {
  'ai.video_max_cents': 600,
  'ai.daily_cap_cents': 4000,
  'ai.cost_per_product_cap_micros': 12_000_000,
};
const ACCEPTED = {
  productId: PRODUCT,
  providers: ['kling'],
  eventId: '0197a5c0-0000-7000-8000-0000000000e1',
};

function setup(
  over: {
    options?: ReturnType<typeof creativesOptions>;
    caps?: Record<string, number>;
    post?: () => Response;
  } = {},
) {
  const api = mockApi({
    'GET /api/creatives/options': () => json(200, over.options ?? creativesOptions()),
    'GET /api/limits': () => json(200, limits(over.caps ?? ALL_CAPS)),
    [`POST /api/products/${PRODUCT}/creatives`]: over.post ?? (() => json(202, ACCEPTED)),
  });
  const onClose = vi.fn();
  const user = userEvent.setup();
  renderWithQuery(
    <RequestCreativesDialog
      productId={PRODUCT}
      title="Organizador de geladeira"
      onClose={onClose}
    />,
  );
  return { api, user, onClose };
}

const posts = (api: ReturnType<typeof mockApi>) =>
  api.to(`POST /api/products/${PRODUCT}/creatives`);

describe('o que o diálogo diz antes de o dono pedir', () => {
  it('o que a rodada faz (5 × 3 = 15 vídeos por provedor) e para qual produto', async () => {
    setup();
    expect(await screen.findByTestId('request-product')).toHaveTextContent(
      'Organizador de geladeira',
    );
    expect(
      await screen.findByText(/5 conceitos com 3\s+ganchos cada \(15 vídeos por provedor\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Com 3 aprovados o produto está pronto/)).toBeInTheDocument();
  });

  it('o provedor padrão com licença já vem escolhido; o sem licença (P3) não se escolhe e diz por quê', async () => {
    setup();
    const kling = await screen.findByTestId('provider-kling');
    expect(kling.querySelector('input')).toBeChecked();
    expect(kling).toHaveTextContent('(o padrão)');
    expect(kling).toHaveTextContent('US$ 0,0840 por segundo');
    expect(kling).toHaveTextContent('vídeos de 5 ou 10 s');
    expect(kling).toHaveTextContent('ainda não foram conferidos numa chamada de verdade');

    const veo = screen.getByTestId('provider-veo');
    expect(veo.querySelector('input')).toBeDisabled();
    expect(screen.getByTestId('provider-veo-blocked')).toHaveTextContent('pendência P3');
    expect(screen.getByTestId('provider-veo-blocked')).toHaveTextContent('nada será gerado');
  });

  it('o pior caso de custo, em dólares inteiros e para cima: 15 vídeos de 5 a 10 s no Kling', async () => {
    setup();
    const estimate = await screen.findByTestId('request-estimate');
    // 84.000 micros × 5 s × 15 = US$ 6,30; × 10 s = US$ 12,60
    expect(estimate).toHaveTextContent('até 15 vídeos custam de US$ 6,30 a US$ 12,60');
    expect(estimate).toHaveTextContent('Cada vídeo só é pedido se couber nos seus três tetos');
  });

  it('dois provedores licenciados são o bake-off: os mesmos roteiros nos dois, e o custo soma', async () => {
    const options = creativesOptions();
    options.providers[1] = { ...options.providers[1]!, commercialUseOk: true };
    const { user } = setup({ options });
    await user.click(
      (await screen.findByTestId('provider-veo')).querySelector('input') as HTMLInputElement,
    );
    expect(screen.getByText(/os mesmos roteiros nos dois/)).toBeInTheDocument();
    // Kling 630..1260 + Veo (400.000 × 4 × 15 = US$ 24,00 .. × 8 = US$ 48,00)
    expect(screen.getByTestId('request-estimate')).toHaveTextContent(
      'até 30 vídeos custam de US$ 30,30 a US$ 60,60',
    );
  });

  it('se o provedor padrão não tem licença, nada vem escolhido e o pedido não vai', async () => {
    const options = creativesOptions();
    options.providers[0] = { ...options.providers[0]!, commercialUseOk: false };
    setup({ options });
    expect(await screen.findByTestId('request-submit')).toBeDisabled();
    expect(screen.queryByTestId('request-estimate')).toBeNull();
  });

  it('no modo de testes avisa que os vídeos são simulados e oferece o provedor falso', async () => {
    const base = creativesOptions({ simulated: true });
    base.providers.push({
      id: 'fake',
      commercialUseOk: true,
      verified: true,
      pricePerSecondUsdMicros: 1_000,
      allowedSeconds: [5, 10],
    });
    setup({ options: base });
    expect(await screen.findByTestId('request-simulated')).toHaveTextContent('simulados');
    expect(screen.getByTestId('provider-fake')).toHaveTextContent('Simulado');
  });
});

describe('os três tetos', () => {
  it('faltando algum, o pedido não vai e o dono é mandado para os tetos (nenhum vídeo é gerado sem eles)', async () => {
    const { api } = setup({ caps: { 'ai.video_max_cents': 600 } });
    const alert = await screen.findByTestId('request-caps-missing');
    expect(alert).toHaveTextContent('teto do dia, teto por produto');
    expect(alert).toHaveTextContent('nenhum vídeo é gerado');
    expect(within(alert).getByRole('link', { name: 'Tetos de IA e vídeo' })).toHaveAttribute(
      'href',
      '/creatives#tetos',
    );
    expect(screen.getByTestId('request-submit')).toBeDisabled();
    expect(posts(api)).toHaveLength(0);
  });
});

describe('pedir', () => {
  it('envia os provedores e a nota (sem espaços nas pontas), e confirma o que vai acontecer', async () => {
    const { api, user } = setup();
    await screen.findByTestId('request-estimate');
    await user.type(
      screen.getByLabelText(/Uma nota para o Diretor de Criação/),
      '  mais calor nas falas  ',
    );
    await user.click(screen.getByTestId('request-submit'));
    const done = await screen.findByTestId('request-done');
    expect(done).toHaveTextContent('Rodada pedida');
    expect(done).toHaveTextContent('o Auditor os confere antes de qualquer gasto');
    expect(posts(api)[0]?.body).toEqual({ providers: ['kling'], note: 'mais calor nas falas' });
  });

  it('sem nota, o campo nem vai no pedido', async () => {
    const { api, user } = setup();
    await screen.findByTestId('request-estimate');
    await user.click(screen.getByTestId('request-submit'));
    await screen.findByTestId('request-done');
    expect(posts(api)[0]?.body).toEqual({ providers: ['kling'] });
  });

  it('a Alfred recusa (409): o motivo dela, em português, fica na tela e nada foi pedido', async () => {
    const { user } = setup({
      post: () =>
        problem(
          409,
          'creatives.already_in_progress',
          'Já há uma rodada de criativos andando (ou parada à espera de você) para este produto.',
        ),
    });
    await screen.findByTestId('request-estimate');
    await user.click(screen.getByTestId('request-submit'));
    expect(await screen.findByTestId('request-error')).toHaveTextContent('Já há uma rodada');
    expect(screen.queryByTestId('request-done')).toBeNull();
    expect(screen.getByTestId('request-submit')).toBeEnabled();
  });

  it('sem o tempo real o botão fica desativado (§12.2)', async () => {
    setup();
    await screen.findByTestId('request-estimate');
    useJarvisStore.setState({ connection: 'stale' });
    await waitFor(() => expect(screen.getByTestId('request-submit')).toBeDisabled());
  });

  it('Cancelar fecha o diálogo sem pedir nada', async () => {
    const { api, user, onClose } = setup();
    await screen.findByTestId('request-estimate');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenCalled();
    expect(posts(api)).toHaveLength(0);
  });
});

describe('leitura que falha', () => {
  it('as opções não carregam: o motivo aparece e nada é oferecido', async () => {
    mockApi({
      'GET /api/creatives/options': () => problem(500, 'internal', 'falhou'),
      'GET /api/limits': () => json(200, limits(ALL_CAPS)),
    });
    renderWithQuery(
      <RequestCreativesDialog productId={PRODUCT} title={null} onClose={() => undefined} />,
    );
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('request-submit')).toBeNull();
  });
});
