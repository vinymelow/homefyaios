// @vitest-environment jsdom
/**
 * O painel dos três tetos de IA e vídeo (§13.5, T-511; ADR-041 ponto 13; G-115). Definir os três é o ato de AUTORIZAR o gasto com
 * vídeo: sem eles nada é gerado (INV-011). O dono digita em dólares e a conta é de inteiros (INV-010). O número do pacote é só uma
 * dica "a confirmar" e nunca vira o valor. Definir pede a passkey recente.
 */
import { startAuthentication } from '@simplewebauthn/browser';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CapsPanel } from '@/components/creatives/CapsPanel';
import { json, limits, mockApi, problem, renderWithQuery, resetStore } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

beforeEach(() => {
  resetStore();
  vi.mocked(startAuthentication).mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const KEY = {
  video: 'ai.video_max_cents',
  daily: 'ai.daily_cap_cents',
  product: 'ai.cost_per_product_cap_micros',
} as const;

const saved = (key: string, value: number, previous: number | null = null) => ({
  key,
  value,
  previous,
  changed: true,
  updatedAt: '2026-10-10T12:00:00.000Z',
});

function setup(defined: Record<string, number> = {}, extra: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({ 'GET /api/limits': () => json(200, limits(defined)), ...extra });
  const user = userEvent.setup();
  renderWithQuery(<CapsPanel />);
  return { api, user };
}

describe('o que o painel diz', () => {
  it('sem os três tetos: avisa que nenhum vídeo é gerado e diz quais faltam; nada vem preenchido', async () => {
    setup();
    const missing = await screen.findByTestId('caps-missing');
    expect(missing).toHaveTextContent(
      'Falta definir: teto por vídeo, teto do dia, teto por produto',
    );
    expect(missing).toHaveTextContent('nenhum vídeo é gerado');
    for (const key of Object.values(KEY)) {
      expect(screen.getByTestId(`cap-input-${key}`)).toHaveValue('');
      expect(screen.getByTestId(`cap-current-${key}`)).toHaveTextContent('não definido');
    }
  });

  it('o número do pacote aparece só como referência a confirmar, na unidade do teto, e não preenche nada (G-115)', async () => {
    setup();
    const video = await screen.findByTestId(`cap-reference-${KEY.video}`);
    expect(video).toHaveTextContent('Referência do pacote: US$ 6,00, a confirmar');
    expect(screen.getByTestId(`cap-reference-${KEY.daily}`)).toHaveTextContent('US$ 40,00');
    // O teto por produto nunca teve número no pacote: nenhuma referência.
    expect(screen.queryByTestId(`cap-reference-${KEY.product}`)).toBeNull();
    expect(screen.getByTestId(`cap-input-${KEY.video}`)).toHaveValue('');
    expect(screen.getByTestId(`cap-save-${KEY.video}`)).toBeDisabled();
  });

  it('com os três definidos: diz que o Alfred pode pedir vídeos, dentro deles, e mostra cada valor', async () => {
    setup({ [KEY.video]: 600, [KEY.daily]: 4000, [KEY.product]: 12_500_000 });
    expect(await screen.findByTestId('caps-ok')).toHaveTextContent('Os três tetos estão definidos');
    expect(screen.getByTestId(`cap-current-${KEY.video}`)).toHaveTextContent('US$ 6,00');
    expect(screen.getByTestId(`cap-current-${KEY.daily}`)).toHaveTextContent('US$ 40,00');
    expect(screen.getByTestId(`cap-current-${KEY.product}`)).toHaveTextContent('US$ 12,5000');
  });

  it('zero é um teto definido (desliga a geração), não "indefinido"', async () => {
    setup({ [KEY.video]: 0, [KEY.daily]: 0, [KEY.product]: 0 });
    expect(await screen.findByTestId('caps-ok')).toBeInTheDocument();
    expect(screen.getByTestId(`cap-current-${KEY.video}`)).toHaveTextContent('US$ 0,00');
  });
});

describe('definir um teto', () => {
  it('"6,50" vira 650 centavos; o teto por produto vira micro-dólares; a lista é relida', async () => {
    let video: number | null = null;
    const { api, user } = setup(
      {},
      {
        [`PUT /api/limits/${KEY.video}`]: (call) => {
          video = (call.body as { value: number }).value;
          return json(200, saved(KEY.video, video));
        },
        [`PUT /api/limits/${KEY.product}`]: (call) =>
          json(200, saved(KEY.product, (call.body as { value: number }).value)),
      },
    );
    await screen.findByTestId('caps-missing');

    await user.type(screen.getByTestId(`cap-input-${KEY.video}`), '6,50');
    await user.click(screen.getByTestId(`cap-save-${KEY.video}`));
    expect(await screen.findByTestId(`cap-saved-${KEY.video}`)).toHaveTextContent(
      'Definido: US$ 6,50',
    );
    expect(api.to(`PUT /api/limits/${KEY.video}`)[0]?.body).toEqual({ value: 650 });
    expect(video).toBe(650);

    await user.type(screen.getByTestId(`cap-input-${KEY.product}`), '12,5');
    await user.click(screen.getByTestId(`cap-save-${KEY.product}`));
    await waitFor(() => expect(api.to(`PUT /api/limits/${KEY.product}`)).toHaveLength(1));
    expect(api.to(`PUT /api/limits/${KEY.product}`)[0]?.body).toEqual({ value: 12_500_000 });
    // Depois de definir, a lista é relida (a Alfred é a fonte da verdade).
    await waitFor(() => expect(api.to('GET /api/limits').length).toBeGreaterThanOrEqual(2));
  });

  it('valor que não é dinheiro é recusado antes de ir ao servidor', async () => {
    const { api, user } = setup();
    await screen.findByTestId('caps-missing');
    const input = screen.getByTestId(`cap-input-${KEY.daily}`);
    await user.type(input, '1.000,00');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId(`cap-save-${KEY.daily}`)).toBeDisabled();
    expect(api.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
  });

  it('valor fora da faixa do teto (acima do máximo) também', async () => {
    const { user } = setup();
    await screen.findByTestId('caps-missing');
    await user.type(screen.getByTestId(`cap-input-${KEY.video}`), '101'); // o máximo são 10.000 centavos = US$ 100,00
    expect(screen.getByTestId(`cap-input-${KEY.video}`)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId(`cap-save-${KEY.video}`)).toBeDisabled();
  });

  it('pede a passkey recente, repete o MESMO pedido (mesma chave) e só então grava', async () => {
    let attempts = 0;
    const { api, user } = setup(
      {},
      {
        [`PUT /api/limits/${KEY.daily}`]: () => {
          attempts += 1;
          return attempts === 1
            ? problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.')
            : json(200, saved(KEY.daily, 4000));
        },
        'POST /auth/reauth/options': () =>
          json(200, {
            challengeId: '0197a5c0-0000-7000-8000-0000000000aa',
            options: { challenge: 'abc' },
          }),
        'POST /auth/reauth/verify': () => json(200, { strongUntil: '2026-10-10T12:05:00.000Z' }),
      },
    );
    vi.mocked(startAuthentication).mockResolvedValue({ id: 'cred' } as never);
    await screen.findByTestId('caps-missing');
    await user.type(screen.getByTestId(`cap-input-${KEY.daily}`), '40');
    await user.click(screen.getByTestId(`cap-save-${KEY.daily}`));

    expect(await screen.findByTestId(`cap-saved-${KEY.daily}`)).toHaveTextContent('US$ 40,00');
    const puts = api.to(`PUT /api/limits/${KEY.daily}`);
    expect(puts).toHaveLength(2);
    expect(puts[1]?.body).toEqual({ value: 4000 });
    expect(puts[1]?.headers['idempotency-key']).toBe(puts[0]?.headers['idempotency-key']);
    expect(startAuthentication).toHaveBeenCalledTimes(1);
  });

  it('a passkey recusada: o teto NÃO é definido e o dono lê o motivo', async () => {
    const { api, user } = setup(
      {},
      {
        [`PUT /api/limits/${KEY.video}`]: () =>
          problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.'),
        'POST /auth/reauth/options': () =>
          json(200, {
            challengeId: '0197a5c0-0000-7000-8000-0000000000aa',
            options: { challenge: 'abc' },
          }),
      },
    );
    vi.mocked(startAuthentication).mockRejectedValue(
      Object.assign(new Error('cancelado'), { name: 'NotAllowedError' }),
    );
    await screen.findByTestId('caps-missing');
    await user.type(screen.getByTestId(`cap-input-${KEY.video}`), '6');
    await user.click(screen.getByTestId(`cap-save-${KEY.video}`));
    expect(await screen.findByTestId(`cap-error-${KEY.video}`)).toHaveTextContent('cancelada');
    expect(api.to(`PUT /api/limits/${KEY.video}`)).toHaveLength(1);
    expect(screen.queryByTestId(`cap-saved-${KEY.video}`)).toBeNull();
  });

  it('o servidor recusa a faixa: o motivo dele aparece', async () => {
    const { user } = setup(
      {},
      {
        [`PUT /api/limits/${KEY.video}`]: () =>
          problem(
            400,
            'limit.out_of_range',
            'Teto por vídeo: informe um número inteiro de 0 a 10000.',
          ),
      },
    );
    await screen.findByTestId('caps-missing');
    await user.type(screen.getByTestId(`cap-input-${KEY.video}`), '6');
    await user.click(screen.getByTestId(`cap-save-${KEY.video}`));
    expect(await screen.findByTestId(`cap-error-${KEY.video}`)).toHaveTextContent('de 0 a 10000');
  });
});

describe('quando a leitura falha', () => {
  it('mostra o erro e dá para tentar de novo', async () => {
    let attempts = 0;
    mockApi({
      'GET /api/limits': () => {
        attempts += 1;
        return attempts === 1 ? problem(500, 'internal', 'falhou') : json(200, limits());
      },
    });
    const user = userEvent.setup();
    renderWithQuery(<CapsPanel />);
    await user.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('caps-missing')).toBeInTheDocument();
  });
});

describe('os tetos das imagens da página (M5b, ADR-046; G-163)', () => {
  const SITE = {
    image: 'ai.site.image_max_cents',
    daily: 'ai.site.daily_cap_cents',
    product: 'ai.site.per_product_cap_cents',
  } as const;

  it('sem eles: diz que nenhuma imagem é gerada e que a página segue só com as fotos do produto; nada vem preenchido', async () => {
    setup();
    const missing = await screen.findByTestId('site-caps-missing');
    expect(missing).toHaveTextContent('Falta definir: teto por imagem');
    expect(missing).toHaveTextContent('nenhuma imagem é gerada');
    expect(screen.getByTestId('site-caps')).toHaveTextContent('só com as fotos do produto');
    for (const key of Object.values(SITE)) {
      expect(screen.getByTestId(`cap-input-${key}`)).toHaveValue('');
      expect(screen.getByTestId(`cap-current-${key}`)).toHaveTextContent('não definido');
    }
  });

  it('com os três definidos: diz que estão definidos e mostra cada valor em dólares', async () => {
    setup({ [SITE.image]: 10, [SITE.daily]: 500, [SITE.product]: 1_000 });
    expect(await screen.findByTestId('site-caps-ok')).toBeInTheDocument();
    expect(screen.getByTestId(`cap-current-${SITE.image}`)).toHaveTextContent('US$ 0,10');
    expect(screen.getByTestId(`cap-current-${SITE.daily}`)).toHaveTextContent('US$ 5,00');
    expect(screen.getByTestId(`cap-current-${SITE.product}`)).toHaveTextContent('US$ 10,00');
  });

  it('definir um teto da página manda centavos inteiros, com a passkey, como os de vídeo (INV-010)', async () => {
    vi.mocked(startAuthentication).mockResolvedValue({} as never);
    let body: unknown = null;
    const { user } = setup(
      {},
      {
        [`PUT /api/limits/${SITE.image}`]: (call) => {
          body = call.body;
          return json(200, saved(SITE.image, 8));
        },
      },
    );
    await user.type(await screen.findByTestId(`cap-input-${SITE.image}`), '0,08');
    await user.click(screen.getByTestId(`cap-save-${SITE.image}`));
    expect(await screen.findByTestId(`cap-saved-${SITE.image}`)).toHaveTextContent('US$ 0,08');
    expect(body).toEqual({ value: 8 });
  });
});
