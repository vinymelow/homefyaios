/**
 * Como o dono prefere falar (ADR-066): mãos livres (padrão) ou segurar para falar. A escolha fica neste aparelho (`localStorage`), só a
 * palavra `free` ou `ptt`; nada da conversa. Sem armazenamento (janela privada), vale o padrão.
 */
export type MicMode = 'free' | 'ptt';

export const MIC_MODE_STORAGE_KEY = 'hfy.voice.mic';

export function readMicMode(storage: Pick<Storage, 'getItem'> | null | undefined): MicMode {
  try {
    return storage?.getItem(MIC_MODE_STORAGE_KEY) === 'ptt' ? 'ptt' : 'free';
  } catch {
    return 'free';
  }
}

export function writeMicMode(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  mode: MicMode,
): void {
  try {
    storage?.setItem(MIC_MODE_STORAGE_KEY, mode);
  } catch {
    /* sem armazenamento: a escolha só não é lembrada */
  }
}

const listeners = new Set<() => void>();

/** Para `useSyncExternalStore`: avisa quando a escolha muda (nesta aba, por `writeMicMode`; em outra aba, pelo evento `storage`). */
export function subscribeMicMode(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === MIC_MODE_STORAGE_KEY || event.key === null) listener();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

export const getMicModeSnapshot = (): MicMode =>
  readMicMode(typeof window === 'undefined' ? null : window.localStorage);

/** No servidor e na primeira pintura vale o padrão; o aparelho corrige logo depois. */
export const getMicModeServerSnapshot = (): MicMode => 'free';

/** Guarda a escolha e avisa quem está ouvindo. */
export function chooseMicMode(mode: MicMode): void {
  writeMicMode(typeof window === 'undefined' ? null : window.localStorage, mode);
  for (const listener of listeners) listener();
}
