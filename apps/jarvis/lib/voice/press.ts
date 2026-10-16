/**
 * O botão de falar (push-to-talk; §12.4): SEGURAR abre o microfone enquanto durar; um toque curto o deixa aberto ("travado") até o
 * próximo toque, para quem não consegue segurar. Função pura sobre os instantes, para testar sem relógio nem DOM.
 */
export const TAP_MS = 300;

export interface PressState {
  /** O microfone deve estar aberto. */
  talking: boolean;
  /** Foi um toque que travou o microfone aberto. */
  latched: boolean;
  /** Quando o botão foi apertado (a pressão em andamento), ou `null`. */
  downAt: number | null;
}

export const initialPress: PressState = { talking: false, latched: false, downAt: null };

/** O botão desceu. Se o microfone estava travado aberto, este toque vai fechá-lo ao soltar. */
export function pressDown(state: PressState, now: number): PressState {
  if (state.downAt !== null) return state; // repetição de tecla ou segundo ponteiro: a pressão já está em andamento
  return { ...state, talking: true, downAt: now };
}

/** O botão subiu: depois de um toque curto o microfone fica travado aberto; depois de segurar, ou de um toque que o destrava, fecha. */
export function pressUp(state: PressState, now: number): PressState {
  if (state.downAt === null) return state;
  const held = now - state.downAt;
  if (state.latched) return { talking: false, latched: false, downAt: null };
  if (held < TAP_MS) return { talking: true, latched: true, downAt: null };
  return { talking: false, latched: false, downAt: null };
}

/** A pressão foi cancelada (o ponteiro saiu do botão, a aba perdeu o foco): fecha o microfone, nunca o deixa aberto por acidente. */
export function pressCancel(): PressState {
  return initialPress;
}
