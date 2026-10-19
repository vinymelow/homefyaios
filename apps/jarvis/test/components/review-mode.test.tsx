// @vitest-environment jsdom
/**
 * O modo revisão (§13.5, T-511): um vídeo por vez, em tela cheia. O critério do M5 é revisar 15 vídeos em menos de 5 minutos só com
 * o teclado ou no celular: `A` aprova e passa ao próximo, `R` abre os cinco motivos (1 a 5), `Enter` confirma e `Esc` volta. Nenhuma
 * tecla decide sem querer (enquanto os motivos estão abertos, `A` não aprova), a tela segue em frente sem esperar a rede, e se a
 * Alfred recusar (o vídeo mudou) o aviso aparece e o vídeo volta à fila (INV-011: na dúvida, nada é gravado).
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewMode } from '@/components/creatives/ReviewMode';
import { useJarvisStore } from '@/lib/store';
import {
  creativeDetail,
  creativeView,
  json,
  mockApi,
  passingChecks,
  problem,
  renderWithQuery,
  resetStore,
  stubDialog,
} from './support';

beforeEach(() => {
  resetStore();
  stubDialog();
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  HTMLMediaElement.prototype.pause = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const videos = [
  creativeView({ conceptId: 'c1', hookId: 'h1', hookLine: 'Primeiro gancho' }),
  creativeView({ conceptId: 'c1', hookId: 'h2', hookLine: 'Segundo gancho' }),
  creativeView({ conceptId: 'c1', hookId: 'h3', hookLine: 'Terceiro gancho' }),
];

function routes(over: Record<string, () => Response> = {}) {
  const detail = Object.fromEntries(
    videos.map((video) => [
      `GET /api/creatives/${video.id}`,
      () => json(200, creativeDetail({}, video)),
    ]),
  );
  const review = Object.fromEntries(
    videos.map((video) => [
      `POST /api/creatives/${video.id}/review`,
      () =>
        json(200, {
          id: video.id,
          status: 'approved',
          decision: 'approve',
          reviewedAt: '2026-10-10T12:00:00.000Z',
        }),
    ]),
  );
  return { ...detail, ...review, ...over };
}

async function open(over: Record<string, () => Response> = {}) {
  const api = mockApi(routes(over));
  const onClose = vi.fn();
  const user = userEvent.setup();
  renderWithQuery(<ReviewMode items={videos} onClose={onClose} />);
  await screen.findByTestId('creative-video');
  return { api, user, onClose };
}

const posts = (api: ReturnType<typeof mockApi>, video = videos[0]) =>
  api.to(`POST /api/creatives/${video?.id}/review`);
const progress = () => screen.getByTestId('review-progress').textContent;
const press = (user: ReturnType<typeof userEvent.setup>, keys: string) => user.keyboard(keys);

describe('a tela de cada vídeo', () => {
  it('mostra o vídeo pelo PROXY da Alfred (nunca um endereço do armazenamento), o gancho e por que ele está aqui', async () => {
    await open();
    const video = screen.getByTestId('creative-video');
    expect(video).toHaveAttribute('src', `/api/creatives/${videos[0]?.id}/media`);
    expect(video).toHaveAttribute('aria-label', `Vídeo ${videos[0]?.name}`);
    expect(screen.getByText(/Primeiro gancho/)).toBeInTheDocument();
    expect(screen.getByTestId('review-why')).toHaveTextContent(
      'Um dos primeiros vídeos desta categoria',
    );
    expect(progress()).toBe('Vídeo 1 de 3');
    // O vídeo do provedor falso nunca se passa por verdadeiro.
    expect(screen.getByTestId('simulated-badge')).toBeInTheDocument();
    // O próximo já vai sendo baixado, escondido.
    expect(screen.getByTestId('review-preload')).toHaveAttribute(
      'src',
      `/api/creatives/${videos[1]?.id}/media`,
    );
  });

  it('o que as checagens não conseguiram medir aparece com o motivo, para o dono conferir', async () => {
    const unknown = creativeView({
      conceptId: 'c2',
      checks: passingChecks().map((check) =>
        check.id === 'CK-PRODUCT'
          ? { ...check, result: 'unknown' as const, detail: 'Ninguém olhou os quadros.' }
          : check,
      ),
      reviewRequiredReason: 'visual_unverified',
    });
    mockApi({
      [`GET /api/creatives/${unknown.id}`]: () =>
        json(200, creativeDetail({ visualSource: 'unavailable' }, unknown)),
    });
    renderWithQuery(<ReviewMode items={[unknown]} onClose={() => undefined} />);
    const problems = await screen.findByTestId('review-problems');
    expect(within(problems).getByText(/Produto certo no vídeo/)).toBeInTheDocument();
    expect(problems).toHaveTextContent('não verificado');
    expect(
      await screen.findByText(/Ninguém olhou os quadros deste vídeo: confira/),
    ).toBeInTheDocument();
  });
});

describe('só com o teclado', () => {
  it('A aprova e passa ao próximo sem esperar a rede', async () => {
    const { api, user } = await open();
    await press(user, 'a');
    expect(progress()).toBe('Vídeo 2 de 3 · 1 decidido');
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0]?.body).toEqual({ decision: 'approve', expectedStatus: 'in_review' });
    expect(screen.getByText(/Segundo gancho/)).toBeInTheDocument();
  });

  it('R abre os motivos, 1 e 3 marcam, Enter rejeita com eles e passa ao próximo', async () => {
    const { api, user } = await open();
    await press(user, 'r');
    expect(screen.getByTestId('review-reject')).toBeInTheDocument();
    await press(user, '13');
    expect(within(screen.getByTestId('reason-wrong_product')).getByRole('checkbox')).toBeChecked();
    expect(within(screen.getByTestId('reason-claim')).getByRole('checkbox')).toBeChecked();
    expect(within(screen.getByTestId('reason-other')).getByRole('checkbox')).not.toBeChecked();
    await press(user, '{Enter}');
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0]?.body).toEqual({
      decision: 'reject',
      expectedStatus: 'in_review',
      reasons: ['wrong_product', 'claim'],
    });
    expect(progress()).toBe('Vídeo 2 de 3 · 1 decidido');
    expect(screen.queryByTestId('review-reject')).toBeNull();
  });

  it('rejeitar sem escolher motivo vale "outro motivo"; marcar de novo desmarca', async () => {
    const { api, user } = await open();
    await press(user, 'r');
    await press(user, '22'); // marca e desmarca
    await press(user, '{Enter}');
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0]?.body).toMatchObject({ decision: 'reject', reasons: ['other'] });
  });

  it('enquanto escolhe os motivos, A não aprova (uma tecla errada nunca decide o contrário)', async () => {
    const { api, user } = await open();
    await press(user, 'r');
    await press(user, 'a');
    await press(user, 's');
    expect(screen.getByTestId('review-reject')).toBeInTheDocument();
    expect(progress()).toBe('Vídeo 1 de 3');
    expect(posts(api)).toHaveLength(0);
  });

  it('Esc com os motivos abertos volta um passo e NÃO fecha a revisão', async () => {
    const { api, user, onClose } = await open();
    await press(user, 'r');
    await press(user, '{Escape}');
    expect(screen.queryByTestId('review-reject')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(posts(api)).toHaveLength(0);
    expect(screen.getByTestId('review-approve')).toBeInTheDocument();
  });

  it('S pula, a seta para a esquerda volta, e nada é gravado', async () => {
    const { api, user } = await open();
    await press(user, 's');
    expect(progress()).toBe('Vídeo 2 de 3');
    await press(user, 's');
    expect(progress()).toBe('Vídeo 3 de 3');
    await press(user, '{ArrowLeft}');
    expect(progress()).toBe('Vídeo 2 de 3');
    expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  it('Espaço toca ou pausa o vídeo, e M liga ou desliga o som', async () => {
    const { user } = await open();
    const video = screen.getByTestId('creative-video') as HTMLVideoElement;
    Object.defineProperty(video, 'paused', { value: true, configurable: true });
    await press(user, ' ');
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    await press(user, ' ');
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    expect(video.muted).toBe(false);
    await press(user, 'm');
    expect(video.muted).toBe(true);
  });

  it('"?" mostra as teclas', async () => {
    const { user } = await open();
    expect(screen.queryByTestId('review-help')).toBeNull();
    await press(user, '?');
    const help = screen.getByTestId('review-help');
    expect(help).toHaveTextContent('aprova o vídeo e passa ao próximo');
    expect(help).toHaveTextContent('escolha os motivos com 1 a 5');
  });

  it('Ctrl+R é do navegador: não rejeita', async () => {
    const { user } = await open();
    await user.keyboard('{Control>}r{/Control}');
    expect(screen.queryByTestId('review-reject')).toBeNull();
  });
});

describe('no celular: os botões grandes', () => {
  it('Aprovar, Rejeitar e Pular fazem o mesmo que as teclas', async () => {
    const { api, user } = await open();
    await user.click(screen.getByTestId('review-approve'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(progress()).toBe('Vídeo 2 de 3 · 1 decidido');

    await user.click(screen.getByTestId('review-reject-open'));
    await user.click(within(screen.getByTestId('reason-illegible_text')).getByRole('checkbox'));
    await user.click(screen.getByTestId('review-reject-confirm'));
    await waitFor(() => expect(posts(api, videos[1])).toHaveLength(1));
    expect(posts(api, videos[1])[0]?.body).toMatchObject({ reasons: ['illegible_text'] });

    await user.click(screen.getByTestId('review-skip'));
    expect(screen.getByTestId('review-back')).toBeInTheDocument();
  });
});

describe('o fim da fila', () => {
  it('decididos todos, mostra a conclusão e Fechar fecha', async () => {
    const { user, onClose } = await open();
    await press(user, 'aaa');
    expect(await screen.findByTestId('review-finished')).toHaveTextContent('Revisão concluída');
    await waitFor(() =>
      expect(screen.getByTestId('review-finished')).toHaveTextContent('3 aprovados'),
    );
    await user.click(
      within(screen.getByTestId('review-finished')).getByRole('button', { name: 'Fechar' }),
    );
    expect(onClose).toHaveBeenCalled();
  });
});

describe('quando a Alfred recusa', () => {
  it('o vídeo mudou desde que o dono o viu (409): o aviso aparece, nada some, e "Rever este vídeo" volta a ele', async () => {
    const { user } = await open({
      [`POST /api/creatives/${videos[0]?.id}/review`]: () =>
        problem(
          409,
          'creatives.status_changed',
          'Este vídeo mudou desde que você o viu: agora está aprovado. Recarregue a tela e decida de novo.',
        ),
    });
    await press(user, 'a');
    const errors = await screen.findByTestId('review-errors');
    expect(errors).toHaveTextContent('Não gravei a decisão');
    expect(errors).toHaveTextContent('mudou desde que você o viu');
    expect(progress()).toBe('Vídeo 2 de 3');
    await user.click(screen.getByTestId(`review-retry-${videos[0]?.id}`));
    expect(progress()).toBe('Vídeo 1 de 3');
  });
});

describe('o critério do marco: 15 vídeos só com o teclado', () => {
  it('12 aprovações (1 tecla) e 3 rejeições (3 teclas) = 21 teclas, nenhuma espera a rede, e cada decisão chega à Alfred', async () => {
    const queue = Array.from({ length: 15 }, (_, index) =>
      creativeView({
        conceptId: `c${Math.floor(index / 3) + 1}`,
        hookId: `h${(index % 3) + 1}`,
        hookLine: `Gancho ${index + 1}`,
      }),
    );
    // A rede só responde DEPOIS da última tecla: se alguma tecla esperasse a resposta, a fila travaria no primeiro vídeo.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = mockApi({
      ...Object.fromEntries(
        queue.map((video) => [
          `GET /api/creatives/${video.id}`,
          () => json(200, creativeDetail({}, video)),
        ]),
      ),
      ...Object.fromEntries(
        queue.map((video) => [
          `POST /api/creatives/${video.id}/review`,
          async () => {
            await gate;
            return json(200, {
              id: video.id,
              status: 'approved',
              decision: 'approve',
              reviewedAt: '2026-10-10T12:00:00.000Z',
            });
          },
        ]),
      ),
    });
    const user = userEvent.setup();
    renderWithQuery(<ReviewMode items={queue} onClose={() => undefined} />);
    await screen.findByTestId('creative-video');

    // Os vídeos 3, 8 e 14 são rejeitados (R, depois o motivo 1, depois Enter); os outros 12 são aprovados (A).
    const rejected = new Set([2, 7, 13]);
    let keys = 0;
    for (let index = 0; index < queue.length; index += 1) {
      const sequence = rejected.has(index) ? 'r1{Enter}' : 'a';
      keys += rejected.has(index) ? 3 : 1;
      await press(user, sequence);
    }
    expect(keys).toBe(21);
    expect(await screen.findByTestId('review-finished')).toHaveTextContent('Revisão concluída');

    release();
    await waitFor(() => {
      const sent = queue.flatMap((video) => api.to(`POST /api/creatives/${video.id}/review`));
      expect(sent).toHaveLength(15);
    });
    const decisions = queue.map(
      (video) =>
        (api.to(`POST /api/creatives/${video.id}/review`)[0]?.body as { decision: string })
          .decision,
    );
    expect(decisions.filter((decision) => decision === 'approve')).toHaveLength(12);
    expect(decisions.filter((decision) => decision === 'reject')).toHaveLength(3);
    expect(decisions[2]).toBe('reject');
    // Nenhum clique de mouse foi preciso: só teclado (o `user.keyboard` acima).
    await waitFor(() =>
      expect(screen.getByTestId('review-finished')).toHaveTextContent('12 aprovados'),
    );
  });
});

describe('sem o tempo real', () => {
  it('as decisões ficam desativadas e as teclas não fazem nada (§12.2)', async () => {
    const { api, user } = await open();
    useJarvisStore.setState({ connection: 'stale' });
    expect(await screen.findByTestId('review-stale')).toBeInTheDocument();
    expect(screen.getByTestId('review-approve')).toBeDisabled();
    expect(screen.getByTestId('review-reject-open')).toBeDisabled();
    await press(user, 'a');
    await press(user, 'r');
    expect(screen.queryByTestId('review-reject')).toBeNull();
    expect(posts(api)).toHaveLength(0);
    expect(progress()).toBe('Vídeo 1 de 3');
  });
});
