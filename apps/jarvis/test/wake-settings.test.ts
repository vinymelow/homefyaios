/**
 * A escolha por aparelho e a detecção do computador (M12; ADR-054 ponto 3): começa pelo padrão do servidor, vive no navegador, e só o
 * computador (ponteiro fino, sem iOS, com AudioWorklet e WASM) oferece a escuta.
 */
import { describe, expect, it } from 'vitest';
import {
  isWakeCapableDevice,
  readWakeSetting,
  WAKE_SETTING_KEY,
  writeWakeSetting,
  type DeviceHints,
} from '@/lib/voice/wake/settings';
import { wakeIndicator } from '@/lib/voice/wake/status';
import { wakeStatusText } from '@/lib/voice/wake/status-text';

const memory = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
};

describe('a escolha por aparelho', () => {
  it('sem escolha, vale o padrão do servidor; a escolha gravada vence o padrão; sem armazenamento, o padrão', () => {
    const store = memory();
    expect(readWakeSetting(store, false)).toBe(false);
    expect(readWakeSetting(store, true)).toBe(true);
    writeWakeSetting(store, true);
    expect(store.map.get(WAKE_SETTING_KEY)).toBe('on');
    expect(readWakeSetting(store, false)).toBe(true);
    writeWakeSetting(store, false);
    expect(readWakeSetting(store, true)).toBe(false);
    expect(readWakeSetting(null, false)).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error('janela privada');
      },
      setItem: () => {
        throw new Error('janela privada');
      },
      removeItem: () => undefined,
    };
    expect(readWakeSetting(broken, true)).toBe(true);
    expect(() => writeWakeSetting(broken, true)).not.toThrow();
  });
});

describe('só o computador', () => {
  const desktop: DeviceHints = {
    userAgent: 'Mozilla/5.0 (Macintosh) Chrome/130',
    maxTouchPoints: 0,
    finePointer: true,
    hasAudioWorklet: true,
    hasWasm: true,
  };
  it('computador com Chrome: sim; iPhone e iPad: nunca (o iOS não ouve em segundo plano); Android sem ponteiro: não', () => {
    expect(isWakeCapableDevice(desktop)).toBe(true);
    expect(
      isWakeCapableDevice({ ...desktop, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' }),
    ).toBe(false);
    expect(isWakeCapableDevice({ ...desktop, userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0)' })).toBe(
      false,
    );
    expect(
      isWakeCapableDevice({
        ...desktop,
        userAgent: 'Mozilla/5.0 (Linux; Android 15)',
        finePointer: false,
        maxTouchPoints: 5,
      }),
    ).toBe(false);
  });
  it('sem AudioWorklet ou sem WebAssembly, não há detector local', () => {
    expect(isWakeCapableDevice({ ...desktop, hasAudioWorklet: false })).toBe(false);
    expect(isWakeCapableDevice({ ...desktop, hasWasm: false })).toBe(false);
  });
});

describe('o que o dono lê', () => {
  const base = {
    capable: true,
    enabled: true,
    blocked: false,
    error: null,
    listening: false,
  } as const;
  it('estado é texto, nunca só cor', () => {
    expect(wakeStatusText({ ...base, phase: 'off' })).toBe('Escuta desligada');
    expect(wakeStatusText({ ...base, phase: 'listening' })).toBe('Ligando a escuta…');
    expect(wakeStatusText({ ...base, phase: 'listening', listening: true })).toContain('sem rede');
    expect(wakeStatusText({ ...base, phase: 'paused' })).toBe('Escuta pausada');
    expect(wakeStatusText({ ...base, phase: 'calling' })).toBe('Na conversa');
    expect(wakeStatusText({ ...base, phase: 'listening', blocked: true })).toContain('à espera');
    expect(wakeStatusText({ ...base, phase: 'listening', error: 'x' })).toBe('Escuta parada');
  });
  it('o indicador da barra só existe com a escuta ligada num computador, e diz o que o microfone faz', () => {
    expect(wakeIndicator({ ...base, phase: 'listening', listening: true }, 'idle')).toEqual({
      state: 'listening',
      label: 'Ouvindo «Jarvis»',
    });
    expect(wakeIndicator({ ...base, phase: 'paused' }, 'idle')?.state).toBe('paused');
    expect(wakeIndicator({ ...base, phase: 'calling' }, 'active')?.state).toBe('calling');
    expect(wakeIndicator({ ...base, phase: 'listening', blocked: true }, 'idle')?.state).toBe(
      'blocked',
    );
    expect(wakeIndicator({ ...base, enabled: false, phase: 'off' }, 'idle')).toBeNull();
    expect(wakeIndicator({ ...base, capable: false, phase: 'off' }, 'idle')).toBeNull();
  });
});
