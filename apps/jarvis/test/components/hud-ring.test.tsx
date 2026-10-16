// @vitest-environment jsdom
/**
 * O anel do Núcleo (§12.4, §12.5; INV-023): o SVG de sempre e, DEPOIS da primeira pintura e só se o ambiente deixar, o anel 3D. O
 * pacote 3D nunca é baixado antes da primeira pintura nem sem WebGL; o SVG só sai quando o 3D já está desenhando; qualquer falha, ou a
 * perda do contexto, devolve o SVG; o texto e o nome acessível do HUD não dependem do 3D. O pacote 3D é trocado por um componente de
 * mentira (o jsdom não tem WebGL), e o fato de a fábrica dele rodar é o "pacote foi baixado".
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { HudRing } from '@/components/hud/HudRing';
import type { Hud3dOptions } from '@/components/hud/useHud3d';
import type { Hud3dEnv } from '@/lib/hud-3d';

const mocks = vi.hoisted(() => ({
  downloaded: vi.fn(),
  handles: {} as { fail?: () => void },
  breakOnRender: false,
}));

vi.mock('@/components/hud/HudCore3D', () => {
  mocks.downloaded();
  return {
    default: function Fake3d({
      state,
      onReady,
      onFailure,
    }: {
      state: string;
      onReady: () => void;
      onFailure: () => void;
    }) {
      if (mocks.breakOnRender) throw new Error('shader não compilou');
      useEffect(() => {
        mocks.handles.fail = onFailure;
        onReady();
      }, [onFailure, onReady]);
      return <div data-testid="fake-3d" data-state={state} />;
    },
  };
});

const OK: Hud3dEnv = { webgl: true, reducedMotion: false, saveData: false, batteryLow: false };

function setup(env: Hud3dEnv, state: 'idle' | 'alert' = 'idle') {
  let start: (() => void) | undefined;
  const cancel = vi.fn();
  const schedule = vi.fn((fn: () => void) => {
    start = fn;
    return cancel;
  });
  const detect = vi.fn(async () => env);
  const options: Hud3dOptions = { detect, schedule };
  const view = render(<HudRing state={state} options={options} />);
  return { ...view, options, detect, schedule, cancel, start: () => act(async () => start?.()) };
}

const ring = () => screen.getByRole('img');
const svgHidden = () => ring().querySelector('svg')?.classList.contains('hidden');

// Os casos em que o pacote NUNCA é baixado vêm primeiro: depois do primeiro download ele fica em cache para o resto do arquivo.
describe('antes da primeira pintura e com o ambiente contra: o pacote 3D não é baixado', () => {
  it('antes da primeira pintura: SVG; nada é detectado nem baixado até o navegador estar ocioso', () => {
    const { detect, schedule } = setup(OK);
    expect(ring()).toHaveAttribute('data-ring', 'svg');
    expect(svgHidden()).toBe(false);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(detect).not.toHaveBeenCalled();
    expect(mocks.downloaded).not.toHaveBeenCalled();
  });

  it.each([
    ['sem WebGL', { ...OK, webgl: false }],
    ['movimento reduzido', { ...OK, reducedMotion: true }],
    ['economia de dados', { ...OK, saveData: true }],
    ['bateria baixa', { ...OK, batteryLow: true }],
  ])('%s', async (_name, env) => {
    const { detect, start } = setup(env);
    await start();
    await waitFor(() => expect(detect).toHaveBeenCalledTimes(1));
    expect(mocks.downloaded).not.toHaveBeenCalled();
    expect(ring()).toHaveAttribute('data-ring', 'svg');
    expect(screen.queryByTestId('fake-3d')).toBeNull();
  });

  it('a detecção falha: o SVG fica e nada é baixado', async () => {
    let start: (() => void) | undefined;
    const detect = vi.fn(async () => {
      throw new Error('sem API');
    });
    render(
      <HudRing
        state="idle"
        options={{ detect, schedule: (fn) => ((start = fn), () => undefined) }}
      />,
    );
    await act(async () => start?.());
    expect(detect).toHaveBeenCalledTimes(1);
    expect(mocks.downloaded).not.toHaveBeenCalled();
    expect(ring()).toHaveAttribute('data-ring', 'svg');
  });

  it('desmontar antes da hora cancela o agendamento', () => {
    const { unmount, cancel } = setup(OK);
    unmount();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('a detecção termina DEPOIS de a tela sair: nada é baixado nem lança erro', async () => {
    let release: ((env: Hud3dEnv) => void) | undefined;
    let start: (() => void) | undefined;
    const detect = vi.fn(() => new Promise<Hud3dEnv>((resolve) => (release = resolve)));
    const { unmount } = render(
      <HudRing
        state="idle"
        options={{ detect, schedule: (fn) => ((start = fn), () => undefined) }}
      />,
    );
    await act(async () => start?.());
    unmount();
    await act(async () => release?.(OK));
    expect(mocks.downloaded).not.toHaveBeenCalled();
  });
});

describe('o ambiente deixa', () => {
  it('depois da primeira pintura baixa o 3D; o SVG só sai quando o 3D já desenha, e o texto continua', async () => {
    const { start } = setup(OK);
    await start();
    expect(await screen.findByTestId('fake-3d')).toBeInTheDocument();

    expect(mocks.downloaded).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(ring()).toHaveAttribute('data-ring', '3d'));
    expect(svgHidden()).toBe(true);
    expect(screen.getByTestId('fake-3d')).toHaveAttribute('data-state', 'idle');
    // O texto e o nome acessível não dependem do 3D.
    expect(screen.getByText('EM REPOUSO')).toBeInTheDocument();
    expect(ring()).toHaveAccessibleName('Estado do sistema: em repouso, tudo certo');
  });

  it('o 3D recebe o estado do HUD (alerta, voz...) quando ele muda', async () => {
    const { rerender, start, options } = setup(OK);
    await start();
    await screen.findByTestId('fake-3d');
    rerender(<HudRing state="alert" level={2} options={options} />);
    expect(screen.getByTestId('fake-3d')).toHaveAttribute('data-state', 'alert');
    expect(screen.getByText('NÍVEL 2')).toBeInTheDocument();
  });
});

describe('falhas: o SVG volta, sem quebrar a tela', () => {
  it('o contexto WebGL se perde (o 3D avisa): o SVG volta e o 3D não é tentado de novo', async () => {
    const { start } = setup(OK);
    await start();
    await screen.findByTestId('fake-3d');

    act(() => mocks.handles.fail?.());
    expect(ring()).toHaveAttribute('data-ring', 'svg');
    expect(svgHidden()).toBe(false);
    expect(screen.queryByTestId('fake-3d')).toBeNull();
  });

  it('a cena falha ao montar (shader, contexto): a tela não cai e o SVG fica', async () => {
    mocks.breakOnRender = true;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { start } = setup(OK);
      await start();
      await waitFor(() => expect(error).toHaveBeenCalled());
      expect(screen.queryByTestId('fake-3d')).toBeNull();
      expect(ring()).toHaveAttribute('data-ring', 'svg');
      expect(svgHidden()).toBe(false);
      expect(screen.getByText('EM REPOUSO')).toBeInTheDocument();
    } finally {
      mocks.breakOnRender = false;
      error.mockRestore();
    }
  });

  it('com o movimento reduzido ligado no meio do uso, o anel volta ao SVG', async () => {
    let listener: ((event: { matches: boolean }) => void) | undefined;
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: (_type: string, fn: typeof listener) => (listener = fn),
        removeEventListener: vi.fn(),
      })),
    );
    try {
      const { start } = setup(OK);
      await start();
      await screen.findByTestId('fake-3d');
      act(() => listener?.({ matches: true }));
      expect(screen.queryByTestId('fake-3d')).toBeNull();
      expect(ring()).toHaveAttribute('data-ring', 'svg');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
