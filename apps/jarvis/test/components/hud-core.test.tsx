// @vitest-environment jsdom
/** HudCore (§12.4, §13.1): o anel mostra a severidade mais alta, e estado nunca é só cor. */
import { HUD_STATES } from '@homefy/ui-tokens';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HudCore } from '@/components/hud/HudCore';

describe('HudCore', () => {
  it('em repouso: "EM REPOUSO / tudo certo"', () => {
    render(<HudCore state="idle" />);
    const ring = screen.getByRole('img');
    expect(ring).toHaveAttribute('data-state', 'idle');
    expect(ring).toHaveAccessibleName('Estado do sistema: em repouso, tudo certo');
    expect(screen.getByText('EM REPOUSO')).toBeInTheDocument();
  });

  it.each([
    [1, '1', 'tarefa em andamento'],
    [3, '3', 'tarefas em andamento'],
    [0, '0', 'tarefas em andamento'],
  ])('trabalhando com %i tarefa(s): conta e concorda o plural', (count, title, subtitle) => {
    render(<HudCore state="working" workingCount={count} />);
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(subtitle)).toBeInTheDocument();
  });

  it.each([
    [1, 'NÍVEL 1', 'Sem escala'],
    [2, 'NÍVEL 2', 'Anúncios pausados'],
    [3, 'NÍVEL 3', 'Parado'],
  ] as const)('alerta no nível %i escreve o nível no centro (não só cor)', (level, title, name) => {
    render(<HudCore state="alert" level={level} />);
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAccessibleName(
      `Estado do sistema: ${title.toLowerCase()}, ${name}`,
    );
  });

  it('alerta sem nível informado usa 0 (nunca quebra)', () => {
    render(<HudCore state="alert" />);
    expect(screen.getByText('NÍVEL 0')).toBeInTheDocument();
  });

  it('ouvindo e falando têm texto próprio', () => {
    const { rerender } = render(<HudCore state="listening" />);
    expect(screen.getByText('OUVINDO')).toBeInTheDocument();
    rerender(<HudCore state="speaking" />);
    expect(screen.getByText('FALANDO')).toBeInTheDocument();
  });

  it('o anel 3D é uma camada por cima do SVG: enquanto não está pronto o SVG segue; pronto, o SVG sai e o texto fica', () => {
    const { rerender } = render(
      <HudCore state="idle" ring={<canvas data-testid="canvas-3d" />} ringReady={false} />,
    );
    const svg = () => screen.getByRole('img').querySelector('svg');
    expect(screen.getByTestId('canvas-3d')).toBeInTheDocument();
    expect(svg()).not.toHaveClass('hidden');
    expect(screen.getByRole('img')).toHaveAttribute('data-ring', 'svg');

    rerender(<HudCore state="idle" ring={<canvas data-testid="canvas-3d" />} ringReady />);
    expect(svg()).toHaveClass('hidden');
    expect(screen.getByRole('img')).toHaveAttribute('data-ring', '3d');
    expect(screen.getByText('EM REPOUSO')).toBeInTheDocument();
  });

  it('o texto do centro pode ser dado por quem sabe o que está acontecendo (a voz pensando)', () => {
    render(
      <HudCore
        state="working"
        workingCount={0}
        center={{ title: 'PENSANDO', subtitle: 'Jarvis' }}
      />,
    );
    expect(screen.getByText('PENSANDO')).toBeInTheDocument();
    expect(screen.queryByText(/tarefas em andamento/)).toBeNull();
    expect(screen.getByRole('img')).toHaveAccessibleName('Estado do sistema: pensando, Jarvis');
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'working');
  });

  it('só o trabalho gira e só o alerta pulsa (com movimento reduzido o CSS desliga as duas)', () => {
    const ringOf = (state: (typeof HUD_STATES)[number]) => {
      const { container, unmount } = render(<HudCore state={state} />);
      const className = container.querySelectorAll('circle')[1]?.getAttribute('class') ?? '';
      unmount();
      return className;
    };
    expect(ringOf('working')).toContain('ring-working');
    expect(ringOf('alert')).toContain('ring-alert');
    for (const state of ['idle', 'listening', 'speaking'] as const) {
      expect(ringOf(state)).not.toMatch(/ring-(working|alert)/);
    }
  });

  it('cada estado do contrato visual tem uma cor de traço diferente de "só a borda"', () => {
    for (const state of HUD_STATES) {
      const { container, unmount } = render(<HudCore state={state} />);
      expect(container.querySelectorAll('circle')[1]?.getAttribute('class')).toMatch(/stroke-/);
      unmount();
    }
  });

  it('o SVG é decorativo (aria-hidden): quem lê é o rótulo do contêiner', () => {
    const { container } = render(<HudCore state="idle" />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
