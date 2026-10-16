/**
 * Botão de falar (§12.4; ADR-040 ponto 7; INV-026): o microfone só abre enquanto o dono segura o botão. Um toque curto o trava
 * aberto até o próximo toque (para quem não consegue segurar). Cancelar (perder o foco, o ponteiro sair) fecha: nunca fica aberto
 * por acidente. A máquina é pura sobre os instantes, então se prova sem relógio nem tela.
 */
import { describe, expect, it } from 'vitest';
import {
  initialPress,
  pressCancel,
  pressDown,
  pressUp,
  TAP_MS,
  type PressState,
} from '@/lib/voice/press';

const down = (state: PressState, at: number): PressState => pressDown(state, at);
const up = (state: PressState, at: number): PressState => pressUp(state, at);

describe('segurar para falar', () => {
  it('começa fechado, abre ao apertar e fecha ao soltar depois de segurar', () => {
    expect(initialPress).toEqual({ talking: false, latched: false, downAt: null });
    const pressed = down(initialPress, 1000);
    expect(pressed).toEqual({ talking: true, latched: false, downAt: 1000 });
    expect(up(pressed, 1000 + TAP_MS)).toEqual(initialPress); // exatamente no limite já é "segurar"
    expect(up(pressed, 5000)).toEqual(initialPress);
  });

  it('o toque curto trava o microfone aberto; o toque seguinte o fecha', () => {
    const latched = up(down(initialPress, 1000), 1000 + TAP_MS - 1);
    expect(latched).toEqual({ talking: true, latched: true, downAt: null });

    const again = down(latched, 3000);
    expect(again.talking).toBe(true); // ainda aberto enquanto o dedo está no botão
    expect(up(again, 3050)).toEqual(initialPress); // o segundo toque fecha, mesmo curto
    expect(up(again, 9000)).toEqual(initialPress);
  });

  it('repetição de tecla ou segundo ponteiro não reinicia a pressão em andamento', () => {
    const first = down(initialPress, 1000);
    expect(down(first, 1500)).toBe(first);
    // A pressão continua contada desde o primeiro instante: soltar aos 1000+TAP_MS é segurar, não toque.
    expect(up(down(first, 1500), 1000 + TAP_MS)).toEqual(initialPress);
  });

  it('soltar sem ter apertado não muda nada', () => {
    expect(up(initialPress, 1000)).toBe(initialPress);
    const latched = up(down(initialPress, 0), 10);
    expect(up(latched, 2000)).toBe(latched);
  });
});

describe('cancelar', () => {
  it('perder o foco no meio da fala fecha o microfone', () => {
    expect(pressCancel()).toEqual(initialPress);
    expect(pressCancel().talking).toBe(false);
  });
});
