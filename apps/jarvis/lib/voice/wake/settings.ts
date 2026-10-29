/**
 * A escolha "escuta sempre ligada" é POR APARELHO (ADR-054 ponto 3): vive no `localStorage` do navegador e começa pelo padrão que o servidor
 * manda (`voice.wake_word_enabled` de `knowledge/ops/channels.yaml`, hoje desligado). Só o computador a oferece: o iOS não deixa um site
 * ouvir em segundo plano, e no celular o botão de falar continua. Funções puras sobre o armazenamento e o `navigator`, para testar sem tela.
 */

import { WAKE_SETTING_KEY } from './types';

export { WAKE_SETTING_KEY };

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** A escolha deste aparelho, ou o padrão do servidor quando ele ainda não escolheu. Nunca lança (janela privada, armazenamento cheio). */
export function readWakeSetting(storage: Store | null, serverDefault: boolean): boolean {
  try {
    const raw = storage?.getItem(WAKE_SETTING_KEY);
    if (raw === 'on') return true;
    if (raw === 'off') return false;
  } catch {
    /* sem armazenamento: vale o padrão */
  }
  return serverDefault;
}

export function writeWakeSetting(storage: Store | null, enabled: boolean): void {
  try {
    storage?.setItem(WAKE_SETTING_KEY, enabled ? 'on' : 'off');
  } catch {
    /* sem armazenamento: a escolha vale só até recarregar */
  }
}

export interface DeviceHints {
  userAgent: string;
  maxTouchPoints: number;
  /** `matchMedia('(hover: hover) and (pointer: fine)')` casou. */
  finePointer: boolean;
  hasAudioWorklet: boolean;
  hasWasm: boolean;
}

/** É um computador capaz da escuta local: ponteiro fino, nada de iOS, AudioWorklet e WebAssembly presentes. */
export function isWakeCapableDevice(hints: DeviceHints): boolean {
  if (/iPhone|iPad|iPod/i.test(hints.userAgent)) return false;
  if (/Android/i.test(hints.userAgent) && !hints.finePointer) return false;
  if (!hints.finePointer && hints.maxTouchPoints > 0) return false;
  return hints.hasAudioWorklet && hints.hasWasm;
}

/** Lê as dicas do navegador atual (`null` no servidor). */
export function currentDeviceHints(): DeviceHints | null {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  const finePointer = ((): boolean => {
    try {
      return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    } catch {
      return false;
    }
  })();
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    finePointer,
    hasAudioWorklet:
      typeof AudioContext !== 'undefined' && 'audioWorklet' in AudioContext.prototype,
    hasWasm: typeof WebAssembly !== 'undefined',
  };
}
