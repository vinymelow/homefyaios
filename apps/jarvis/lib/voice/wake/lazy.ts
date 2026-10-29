/**
 * A escuta em dois estágios, CARREGADA SOB DEMANDA (M12; ADR-054 ponto 3; INV-023): a casca da tela guarda só este fino invólucro. O controlador
 * de verdade (capacidade do aparelho, máquina de estados, relógio, detector e, depois, o `onnxruntime-web`) e a tela da escuta só descem quando
 * há o que fazer: a escolha deste aparelho está LIGADA, ou o dono abriu a seção "Escuta" do painel. Desligada (o padrão), nenhum byte dela entra
 * na primeira carga.
 */
import { createStore } from 'zustand/vanilla';
import type { VoiceController } from '../controller';
import type { createWakeController, WakeControllerDeps } from './controller';
import {
  INITIAL_WAKE_UI,
  WAKE_SETTING_KEY,
  type WakeConfig,
  type WakeController,
  type WakeUiState,
} from './types';

type WakeModule = { createWakeController: typeof createWakeController };
type Loader = () => Promise<WakeModule>;
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface LazyWakeDeps extends Omit<WakeControllerDeps, 'voice' | 'storage'> {
  voice: VoiceController;
  storage?: Storage_ | null;
  /** Os testes trocam o carregador. */
  load?: Loader;
}

const defaultLoad: Loader = () => import('./controller');

function localStorageOrNull(): Storage_ | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function createLazyWakeController(deps: LazyWakeDeps): WakeController {
  const store = createStore<WakeUiState>(() => ({ ...INITIAL_WAKE_UI }));
  const storage = deps.storage === undefined ? localStorageOrNull() : deps.storage;
  const load = deps.load ?? defaultLoad;

  let config: WakeConfig | null = null;
  let real: WakeController | null = null;
  let loading: Promise<WakeController | null> | null = null;
  let stopMirror: (() => void) | null = null;
  let disposed = false;

  /** A escolha deste aparelho, ou o padrão do servidor se ele ainda não escolheu. */
  const wantsOn = (): boolean => {
    const raw = ((): string | null => {
      try {
        return storage?.getItem(WAKE_SETTING_KEY) ?? null;
      } catch {
        return null;
      }
    })();
    return raw === 'on' || (raw === null && config?.serverDefault === true);
  };

  const ensure = (): Promise<WakeController | null> => {
    loading ??= load().then((module) => {
      if (disposed) return null;
      const { load: _load, ...rest } = deps;
      const controller = module.createWakeController({ ...rest, storage });
      real = controller;
      store.setState(controller.store.getState());
      stopMirror = controller.store.subscribe((state) => store.setState(state));
      if (config !== null) controller.configure(config);
      return controller;
    });
    return loading;
  };

  return {
    store,
    async load() {
      await ensure();
    },
    configure(next) {
      config = next;
      if (real !== null) real.configure(next);
      else if (wantsOn()) void ensure();
    },
    setEnabled(enabled) {
      try {
        storage?.setItem(WAKE_SETTING_KEY, enabled ? 'on' : 'off');
      } catch {
        /* sem armazenamento: a escolha vale só até recarregar */
      }
      if (real !== null) real.setEnabled(enabled);
      else if (enabled) void ensure().then((controller) => controller?.setEnabled(true));
    },
    pause() {
      real?.pause();
    },
    resume() {
      real?.resume();
    },
    dispose() {
      disposed = true;
      stopMirror?.();
      real?.dispose();
    },
  };
}
