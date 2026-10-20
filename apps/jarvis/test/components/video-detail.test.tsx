// @vitest-environment jsdom
/**
 * O vídeo por inteiro (§13.5, T-511). Duas promessas: (1) o dono vê o que as checagens mediram, o que o Auditor apontou, o roteiro e
 * as decisões já tomadas, e nunca um texto de fora vira marcação (INV-004: o roteiro, o gancho e a mensagem de falha aparecem como
 * TEXTO); o vídeo vem sempre do proxy da Alfred, e o do provedor falso diz que é simulado (INV-013). (2) Os botões dependem do
 * estado: só `in_review` aprova, `approved` ainda pode ser rejeitado, só o veredicto do Auditor admite recurso; nenhuma decisão
 * sai sem o tempo real (INV-011) e a que a Alfred recusa (409) não aparece como gravada.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VideoDetail } from '@/components/creatives/VideoDetail';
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

type Routes = Parameters<typeof mockApi>[0];

/** Abre o detalhe de um vídeo; o servidor devolve `detail` (ou o padrão) e aceita a decisão que o teste quiser. */
function open(
  creative = creativeView(),
  options: {
    detail?: Partial<ReturnType<typeof creativeDetail>>;
    routes?: Routes;
    onClose?: () => void;
  } = {},
) {
  const api = mockApi({
    [`GET /api/creatives/${creative.id}`]: () =>
      json(200, creativeDetail(options.detail, creative)),
    ...options.routes,
  });
  const onClose = options.onClose ?? vi.fn();
  const user = userEvent.setup();
  renderWithQuery(<VideoDetail creative={creative} onClose={onClose} />);
  return { api, user, onClose, creative };
}

const reviewKey = (id: string) => `POST /api/creatives/${id}/review`;
const reviewed = (id: string, status: string, decision: string) => () =>
  json(200, { id, status, decision, reviewedAt: '2026-10-10T12:00:00.000Z' });

describe('o vídeo e o que se sabe dele', () => {
  it('o player usa só o proxy da Alfred e diz o que o arquivo mede', async () => {
    const { creative } = open();
    const dialog = screen.getByTestId('video-detail');
    const video = within(dialog).getByTestId('creative-video');
    expect(video).toHaveAttribute('src', `/api/creatives/${creative.id}/media`);
    expect(video.getAttribute('src')).not.toMatch(/^https?:/);
    expect(video).toHaveAttribute('aria-label', `Vídeo ${creative.name}`);
    expect(dialog).toHaveTextContent('10 s · 1080×1920 · com áudio');
    expect(within(dialog).getByRole('heading', { name: creative.name })).toBeInTheDocument();
    await within(dialog).findByTestId('script-beats');
  });

  it('o vídeo do provedor falso é "Simulado"; o de um provedor de verdade não', async () => {
    open(creativeView({ provider: 'fake' }));
    const dialog = screen.getByTestId('video-detail');
    expect(within(dialog).getByTestId('simulated-badge')).toHaveTextContent('Simulado');
    await within(dialog).findByTestId('script-beats');
  });

  it('o vídeo da Kling falsa de rede (conectores falsos) também é "Simulado": o provedor que fala o protocolo não o torna de verdade', async () => {
    open(creativeView({ provider: 'kling', simulated: true }));
    const dialog = screen.getByTestId('video-detail');
    expect(within(dialog).getByTestId('simulated-badge')).toHaveTextContent('Simulado');
    await within(dialog).findByTestId('script-beats');
  });

  it('um vídeo de verdade não leva o selo de simulado', async () => {
    open(creativeView({ provider: 'kling', simulated: false, costUsdMicros: 840_000 }));
    const dialog = screen.getByTestId('video-detail');
    await within(dialog).findByTestId('script-beats');
    expect(within(dialog).queryByTestId('simulated-badge')).toBeNull();
    expect(dialog).toHaveTextContent('Kling · 10 s pedidos · custo US$ 0,8400');
  });

  it('antes do custo real mostra a estimativa, e diz que é estimativa', async () => {
    open(creativeView({ status: 'generating', media: null, costUsdMicros: null }));
    const dialog = screen.getByTestId('video-detail');
    expect(dialog).toHaveTextContent('estimativa US$ 0,8400');
    expect(dialog).not.toHaveTextContent('custo US$');
    await within(dialog).findByTestId('script-beats');
  });

  it('enquanto o vídeo não existe diz o que está acontecendo, sem player', async () => {
    open(creativeView({ status: 'generating', media: null, costUsdMicros: null }));
    const dialog = screen.getByTestId('video-detail');
    expect(within(dialog).queryByTestId('creative-video')).toBeNull();
    expect(within(dialog).getByTestId('video-without-file')).toHaveTextContent(
      'O provedor está gerando este vídeo.',
    );
    await within(dialog).findByTestId('script-beats');
  });

  it('um pedido que ainda não saiu explica que está na fila', async () => {
    open(creativeView({ status: 'requested', media: null, costUsdMicros: null }));
    const dialog = screen.getByTestId('video-detail');
    expect(within(dialog).getByTestId('video-without-file')).toHaveTextContent(
      'O pedido está na fila do provedor',
    );
    await within(dialog).findByTestId('script-beats');
  });

  it('um vídeo que falhou mostra o motivo UMA vez, no resumo', async () => {
    open(
      creativeView({
        status: 'failed',
        media: null,
        costUsdMicros: null,
        failureCode: 'submit_refused',
        failureMessage: 'O provedor recusou o pedido.',
      }),
    );
    const dialog = screen.getByTestId('video-detail');
    expect(within(dialog).getAllByText('O provedor recusou o pedido.')).toHaveLength(1);
    expect(within(dialog).getByTestId('video-without-file')).toHaveTextContent(
      'Este vídeo não tem arquivo.',
    );
    await within(dialog).findByTestId('script-beats');
  });

  it('diz por que o vídeo espera o dono', async () => {
    open(creativeView({ reviewRequiredReason: 'sampled' }));
    expect(await screen.findByTestId('review-why')).toHaveTextContent(
      'Escolhido na amostra de revisão.',
    );
  });

  it('um vídeo rejeitado diz por quem e com quais motivos', async () => {
    open(
      creativeView({
        status: 'rejected',
        rejectedBy: 'owner',
        reviewReasons: ['wrong_product', 'illegible_text'],
        reviewRequiredReason: null,
      }),
    );
    expect(await screen.findByTestId('rejected-by')).toHaveTextContent(
      'Rejeitado por você: Produto errado, Texto ilegível.',
    );
    // Rejeitado não está mais esperando o dono: a frase de "por que está aqui" não aparece.
    expect(screen.queryByTestId('review-why')).toBeNull();
  });
});

describe('o que as checagens e o Auditor dizem', () => {
  const checks = passingChecks().map((check) => {
    if (check.id === 'CK-DURATION')
      return {
        ...check,
        result: 'fail' as const,
        detail: 'O vídeo tem 7 s e o roteiro pedia 10 s.',
      };
    if (check.id === 'CK-PRODUCT')
      return { ...check, result: 'unknown' as const, detail: 'Ninguém olhou os quadros.' };
    return check;
  });

  it('cada checagem com nome, resultado em palavra e o porquê (nunca só a cor)', async () => {
    open(creativeView({ checks, checksPassed: false }));
    const list = await screen.findByTestId('checks-list');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(11);
    const duration = within(list).getByText('Duração').closest('li')!;
    expect(duration).toHaveAttribute('data-result', 'fail');
    expect(duration).toHaveTextContent('Duração (reprovou)');
    expect(duration).toHaveTextContent('O vídeo tem 7 s e o roteiro pedia 10 s.');
    const product = within(list).getByText('Produto certo no vídeo').closest('li')!;
    expect(product).toHaveAttribute('data-result', 'unknown');
    expect(product).toHaveTextContent('Produto certo no vídeo (não verificado)');
    expect(within(list).getByText('Formato do arquivo').closest('li')).toHaveAttribute(
      'data-result',
      'pass',
    );
  });

  it('o selo das checagens conta o que reprovou antes do que passou', async () => {
    open(creativeView({ checks, checksPassed: false }));
    const dialog = screen.getByTestId('video-detail');
    expect(within(dialog).getByTestId('checks-badge')).toHaveTextContent(
      '1 reprovou nas checagens',
    );
    await within(dialog).findByTestId('checks-list');
  });

  it('o resultado visual simulado ou indisponível é dito no título da lista', async () => {
    open(creativeView({ checks }), { detail: { visualSource: 'simulated' } });
    expect(await screen.findByText(/o resultado visual é simulado/)).toBeInTheDocument();
  });

  it('sem ninguém ter olhado os quadros, o título diz isso', async () => {
    open(creativeView({ checks }), { detail: { visualSource: 'unavailable' } });
    expect(await screen.findByText(/ninguém olhou os quadros/)).toBeInTheDocument();
  });

  it('o que o Auditor apontou: regra, onde, trecho (se houver) e como corrigir', async () => {
    open(creativeView({ auditVerdict: 'REWORK', auditIssueCount: 2 }), {
      detail: {
        auditIssues: [
          {
            ruleId: 'CLAIM-001',
            check: 'claims',
            severity: 'high',
            location: 'beat:hook',
            quote: 'Cura a dor nas costas',
            fix: 'Trocar por uma descrição do produto.',
          },
          {
            ruleId: 'DISC-002',
            check: 'disclosure',
            severity: 'medium',
            location: 'meta',
            quote: null,
            fix: 'Marcar o vídeo como feito com IA.',
          },
        ],
      },
    });
    const issues = await screen.findByTestId('audit-issues');
    const [claim, disclosure] = within(issues).getAllByRole('listitem');
    expect(claim).toHaveTextContent('CLAIM-001');
    expect(claim).toHaveTextContent('claims · high · beat:hook');
    expect(claim).toHaveTextContent('“Cura a dor nas costas”');
    expect(claim).toHaveTextContent('Trocar por uma descrição do produto.');
    expect(disclosure).toHaveTextContent('DISC-002');
    // Sem trecho, não se inventa um.
    expect(disclosure).not.toHaveTextContent('“');
    expect(within(screen.getByTestId('video-detail')).getByTestId('audit-badge')).toHaveTextContent(
      'Auditor: refazer (2)',
    );
  });

  it('sem apontamentos do Auditor não há seção vazia', async () => {
    open();
    await screen.findByTestId('script-beats');
    expect(screen.queryByTestId('audit-issues')).toBeNull();
  });
});

describe('o roteiro e as decisões já tomadas', () => {
  it('cada tempo do roteiro: o que se fala, o que aparece na tela e o que se vê; e a chamada', async () => {
    const creative = creativeView({ hookLine: 'Olha só' });
    open(creative);
    const beats = await screen.findByTestId('script-beats');
    const [hook, cta] = within(beats).getAllByRole('listitem');
    expect(hook).toHaveTextContent('0-3s');
    expect(hook).toHaveTextContent('“Olha só”');
    expect(hook).toHaveTextContent('[na tela: Antes]');
    expect(hook).toHaveTextContent('Geladeira bagunçada');
    expect(cta).toHaveTextContent('3-10s');
    // Sem texto na tela, a linha não mostra os colchetes.
    expect(cta).not.toHaveTextContent('[na tela');
    expect(screen.getByText('Chamada: Compre agora')).toBeInTheDocument();
  });

  it('as suas decisões anteriores, com motivos e nota', async () => {
    open(creativeView({ status: 'approved', reviewRequiredReason: null }), {
      detail: {
        reviews: [
          {
            id: '0197a5c0-0000-7000-8000-0000000000e1',
            decision: 'reject',
            reasons: ['claim'],
            note: 'a promessa passa do limite',
            decidedAt: '2026-10-10T11:00:00.000Z',
          },
          {
            id: '0197a5c0-0000-7000-8000-0000000000e2',
            decision: 'appeal',
            reasons: [],
            note: null,
            decidedAt: '2026-10-10T11:30:00.000Z',
          },
        ],
      },
    });
    const history = await screen.findByTestId('review-history');
    const [first, second] = within(history).getAllByRole('listitem');
    expect(first).toHaveTextContent('Rejeitou');
    expect(first).toHaveTextContent('Promessa proibida (claim)');
    expect(first).toHaveTextContent('“a promessa passa do limite”');
    expect(second).toHaveTextContent('Pediu recurso');
    expect(second).not.toHaveTextContent('“');
  });

  it('sem decisões anteriores não há histórico', async () => {
    open();
    await screen.findByTestId('script-beats');
    expect(screen.queryByTestId('review-history')).toBeNull();
  });

  it('INV-004: roteiro, gancho, trechos e falhas vindos de fora aparecem como TEXTO, nunca como marcação', async () => {
    const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const creative = creativeView({
      hookLine: hostile,
      status: 'failed',
      media: null,
      costUsdMicros: null,
      failureMessage: '<b>falhou</b> <a href="https://evil.example">clique</a>',
    });
    const base = creativeDetail({}, creative);
    open(creative, {
      detail: {
        script: {
          ...base.script,
          beats: [{ ...base.script.beats[0]!, spoken: hostile, onScreen: '<u>oferta</u>' }],
          cta: '<i>Compre</i>',
        },
        auditIssues: [
          {
            ruleId: 'X-1',
            check: 'claims',
            severity: 'low',
            location: 'beat:hook',
            quote: '<h1>grande</h1>',
            fix: '<svg onload=alert(3)>',
          },
        ],
      },
    });
    const dialog = screen.getByTestId('video-detail');
    await within(dialog).findByTestId('script-beats');
    for (const tag of ['script', 'img', 'a', 'b', 'u', 'i', 'h1', 'svg:not([aria-hidden])']) {
      expect(dialog.querySelector(tag)).toBeNull();
    }
    expect(within(dialog).getAllByText(/<img src=x onerror=alert\(1\)>/).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/<b>falhou<\/b>/)).toBeInTheDocument();
    expect(within(dialog).getByText('Chamada: <i>Compre</i>')).toBeInTheDocument();
  });

  it('se o detalhe não carrega, o vídeo e o resumo continuam, com um aviso e "Tentar de novo"', async () => {
    const creative = creativeView({ hookLine: 'O gancho da lista' });
    const { user } = open(creative, {
      routes: {
        [`GET /api/creatives/${creative.id}`]: () =>
          problem(500, 'internal', 'A Alfred não conseguiu ler este vídeo.'),
      },
    });
    const dialog = screen.getByTestId('video-detail');
    expect(within(dialog).getByTestId('creative-video')).toBeInTheDocument();
    expect(within(dialog).getByText(/O gancho da lista/)).toBeInTheDocument();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A Alfred não conseguiu ler este vídeo.',
    );
    expect(within(dialog).getByRole('button', { name: 'Tentar de novo' })).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: 'Tentar de novo' }));
  });

  it('fechar avisa quem abriu', async () => {
    const { user, onClose } = open();
    await user.click(screen.getByTestId('video-detail-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('video-detail')).not.toHaveAttribute('open');
  });
});

describe('os botões do dono dependem do estado do vídeo', () => {
  const buttons = () => ({
    approve: screen.queryByTestId('approve'),
    reject: screen.queryByTestId('reject-open'),
    appeal: screen.queryByTestId('appeal'),
  });

  it('esperando o dono: aprovar e rejeitar', async () => {
    open(creativeView({ status: 'in_review' }));
    const found = buttons();
    expect(found.approve).toBeEnabled();
    expect(found.reject).toBeEnabled();
    expect(found.appeal).toBeNull();
    await screen.findByTestId('script-beats');
  });

  it('já aprovado: só dá para mudar de ideia e rejeitar', async () => {
    open(creativeView({ status: 'approved', reviewRequiredReason: null }));
    const found = buttons();
    expect(found.approve).toBeNull();
    expect(found.reject).toBeEnabled();
    expect(found.appeal).toBeNull();
    await screen.findByTestId('script-beats');
  });

  it('rejeitado pelo Auditor: só o recurso, com a explicação do que acontece', async () => {
    open(creativeView({ status: 'rejected', rejectedBy: 'auditor', reviewRequiredReason: null }));
    const found = buttons();
    expect(found.approve).toBeNull();
    expect(found.reject).toBeNull();
    expect(found.appeal).toBeEnabled();
    expect(
      screen.getByText('O vídeo volta para a sua revisão; você decide depois de ver.'),
    ).toBeInTheDocument();
    await screen.findByTestId('script-beats');
  });

  it.each([
    ['rejeitado por você', { status: 'rejected', rejectedBy: 'owner' }],
    ['reprovado nas checagens', { status: 'rejected', rejectedBy: 'checks' }],
    ['gerando', { status: 'generating', media: null }],
    ['na fila', { status: 'requested', media: null }],
    ['esperando a auditoria', { status: 'checked' }],
    ['que falhou', { status: 'failed', media: null }],
    ['cancelado', { status: 'cancelled', media: null }],
  ] as const)('um vídeo %s não tem decisão nenhuma', async (_name, over) => {
    open(creativeView({ ...over, reviewRequiredReason: null }));
    expect(buttons()).toEqual({ approve: null, reject: null, appeal: null });
    expect(screen.queryByRole('region', { name: 'Sua decisão' })).toBeNull();
    await screen.findByTestId('script-beats');
  });
});

describe('aprovar, rejeitar e pedir recurso', () => {
  it('aprovar manda o estado que o dono viu e confirma em palavras', async () => {
    const creative = creativeView({ status: 'in_review' });
    const { api, user } = open(creative, {
      routes: { [reviewKey(creative.id)]: reviewed(creative.id, 'approved', 'approve') },
    });
    await user.click(screen.getByTestId('approve'));
    expect(await screen.findByTestId('review-saved')).toHaveTextContent('Aprovado.');
    const [post] = api.to(reviewKey(creative.id));
    expect(post?.body).toEqual({ decision: 'approve', expectedStatus: 'in_review' });
  });

  it('rejeitar abre os cinco motivos e a nota; sem motivo escolhido nenhum motivo é enviado', async () => {
    const creative = creativeView({ status: 'in_review' });
    const { api, user } = open(creative, {
      routes: { [reviewKey(creative.id)]: reviewed(creative.id, 'rejected', 'reject') },
    });
    await user.click(screen.getByTestId('reject-open'));
    const form = screen.getByTestId('reject-form');
    expect(within(form).getAllByRole('checkbox')).toHaveLength(5);
    expect(screen.queryByTestId('approve')).toBeNull();
    await user.click(screen.getByTestId('reject-confirm'));
    expect(await screen.findByTestId('review-saved')).toHaveTextContent('Rejeitado.');
    const [post] = api.to(reviewKey(creative.id));
    expect(post?.body).toEqual({ decision: 'reject', expectedStatus: 'in_review' });
  });

  it('rejeitar com dois motivos e uma nota: tudo vai junto, e o formulário fecha ao gravar', async () => {
    const creative = creativeView({ status: 'in_review' });
    const { api, user } = open(creative, {
      routes: { [reviewKey(creative.id)]: reviewed(creative.id, 'rejected', 'reject') },
    });
    await user.click(screen.getByTestId('reject-open'));
    await user.click(within(screen.getByTestId('reason-wrong_product')).getByRole('checkbox'));
    await user.click(within(screen.getByTestId('reason-artificial_look')).getByRole('checkbox'));
    await user.type(
      screen.getByLabelText(/Uma nota para o Diretor de Criação/),
      '  a mão tem seis dedos  ',
    );
    await user.click(screen.getByTestId('reject-confirm'));
    await screen.findByTestId('review-saved');
    const [post] = api.to(reviewKey(creative.id));
    expect(post?.body).toEqual({
      decision: 'reject',
      expectedStatus: 'in_review',
      reasons: ['wrong_product', 'artificial_look'],
      note: 'a mão tem seis dedos',
    });
    expect(screen.queryByTestId('reject-form')).toBeNull();
  });

  it('desmarcar um motivo o tira do pedido', async () => {
    const creative = creativeView({ status: 'in_review' });
    const { api, user } = open(creative, {
      routes: { [reviewKey(creative.id)]: reviewed(creative.id, 'rejected', 'reject') },
    });
    await user.click(screen.getByTestId('reject-open'));
    const claim = within(screen.getByTestId('reason-claim')).getByRole('checkbox');
    const other = within(screen.getByTestId('reason-other')).getByRole('checkbox');
    await user.click(claim);
    await user.click(other);
    await user.click(claim);
    await user.click(screen.getByTestId('reject-confirm'));
    await screen.findByTestId('review-saved');
    expect(api.to(reviewKey(creative.id))[0]?.body).toEqual({
      decision: 'reject',
      expectedStatus: 'in_review',
      reasons: ['other'],
    });
  });

  it('"Voltar" fecha o formulário sem enviar nada, e uma nota abandonada não vai junto com a aprovação', async () => {
    const creative = creativeView({ status: 'in_review' });
    const { api, user } = open(creative, {
      routes: { [reviewKey(creative.id)]: reviewed(creative.id, 'approved', 'approve') },
    });
    await user.click(screen.getByTestId('reject-open'));
    await user.type(screen.getByLabelText(/Uma nota para o Diretor de Criação/), 'esquece');
    await user.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(screen.queryByTestId('reject-form')).toBeNull();
    expect(api.to(reviewKey(creative.id))).toHaveLength(0);
    await user.click(screen.getByTestId('approve'));
    await screen.findByTestId('review-saved');
    expect(api.to(reviewKey(creative.id))[0]?.body).toEqual({
      decision: 'approve',
      expectedStatus: 'in_review',
    });
  });

  it('mudar de ideia sobre um aprovado: o pedido leva "approved" como o estado visto', async () => {
    const creative = creativeView({ status: 'approved', reviewRequiredReason: null });
    const { api, user } = open(creative, {
      routes: { [reviewKey(creative.id)]: reviewed(creative.id, 'rejected', 'reject') },
    });
    await user.click(screen.getByTestId('reject-open'));
    await user.click(within(screen.getByTestId('reason-claim')).getByRole('checkbox'));
    await user.click(screen.getByTestId('reject-confirm'));
    await screen.findByTestId('review-saved');
    expect(api.to(reviewKey(creative.id))[0]?.body).toEqual({
      decision: 'reject',
      expectedStatus: 'approved',
      reasons: ['claim'],
    });
  });

  it('pedir recurso do veredito do Auditor volta o vídeo para a revisão', async () => {
    const creative = creativeView({
      status: 'rejected',
      rejectedBy: 'auditor',
      reviewRequiredReason: null,
    });
    const { api, user } = open(creative, {
      routes: { [reviewKey(creative.id)]: reviewed(creative.id, 'in_review', 'appeal') },
    });
    await user.click(screen.getByTestId('appeal'));
    expect(await screen.findByTestId('review-saved')).toHaveTextContent(
      'Recurso pedido: o vídeo voltou para a sua revisão.',
    );
    expect(api.to(reviewKey(creative.id))[0]?.body).toEqual({
      decision: 'appeal',
      expectedStatus: 'rejected',
    });
  });

  it('a Alfred recusa (o vídeo mudou): o aviso aparece e NADA aparece como gravado (INV-011)', async () => {
    const creative = creativeView({ status: 'in_review' });
    const { user } = open(creative, {
      routes: {
        [reviewKey(creative.id)]: () =>
          problem(
            409,
            'creatives.status_changed',
            'Este vídeo mudou desde que você o viu: agora está aprovado. Recarregue a tela e decida de novo.',
          ),
      },
    });
    await user.click(screen.getByTestId('approve'));
    expect(await screen.findByTestId('review-error')).toHaveTextContent(
      'mudou desde que você o viu',
    );
    expect(screen.queryByTestId('review-saved')).toBeNull();
    // O dono pode tentar de novo depois de reler.
    expect(screen.getByTestId('approve')).toBeEnabled();
  });

  it('enquanto a decisão está a caminho os botões ficam desativados: um clique não vira dois', async () => {
    const creative = creativeView({ status: 'in_review' });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { api, user } = open(creative, {
      routes: {
        [reviewKey(creative.id)]: async () => {
          await gate;
          return reviewed(creative.id, 'approved', 'approve')();
        },
      },
    });
    await user.click(screen.getByTestId('approve'));
    await waitFor(() => expect(screen.getByTestId('approve')).toBeDisabled());
    expect(screen.getByTestId('reject-open')).toBeDisabled();
    await user.click(screen.getByTestId('approve'));
    expect(api.to(reviewKey(creative.id))).toHaveLength(1);
    await act(async () => {
      release();
      await gate;
    });
    expect(await screen.findByTestId('review-saved')).toBeInTheDocument();
  });

  it('sem o tempo real as decisões ficam desativadas e nada é enviado (§12.2)', async () => {
    const creative = creativeView({ status: 'in_review' });
    const { api, user } = open(creative);
    useJarvisStore.setState({ connection: 'stale' });
    await waitFor(() => expect(screen.getByTestId('approve')).toBeDisabled());
    expect(screen.getByTestId('reject-open')).toBeDisabled();
    await user.click(screen.getByTestId('approve'));
    expect(api.to(reviewKey(creative.id))).toHaveLength(0);
  });
});
