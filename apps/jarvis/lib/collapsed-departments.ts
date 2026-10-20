'use client';

/**
 * Os blocos de departamento que o dono recolheu na tela Decisões (ADR-042). Fica só neste navegador (`localStorage`): é preferência
 * de tela, não dado do negócio, e nada vai à Alfred. Sem armazenamento (janela privada, dados bloqueados) o estado vale só na
 * memória da aba. `useSyncExternalStore` mantém o servidor e a primeira pintura do cliente iguais (tudo aberto) e só depois aplica
 * o que o navegador lembra.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'jarvis.decisions.collapsed';
const EMPTY: ReadonlySet<string> = new Set();

let state: ReadonlySet<string> = EMPTY;
/** O texto guardado quando `state` foi lido (`undefined`: ainda não lido); mudou por fora (outra aba), lê de novo. */
let lastRaw: string | null | undefined;
/** O armazenamento recusou uma gravação: vale o que a aba sabe, até a próxima visita à tela. */
let memoryOnly = false;
const listeners = new Set<() => void>();

function parse(raw: string | null): ReadonlySet<string> {
  if (!raw) return EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string'))
      : EMPTY;
  } catch {
    return EMPTY;
  }
}

function snapshot(): ReadonlySet<string> {
  if (memoryOnly) return state;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return state; // sem leitura: vale o que a aba já sabe
  }
  if (raw !== lastRaw) {
    state = parse(raw);
    lastRaw = raw;
  }
  return state;
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    // Cada visita à tela recomeça do que o navegador lembra (ou de tudo aberto, se ele não lembra nada).
    memoryOnly = false;
    lastRaw = undefined;
  }
  listeners.add(listener);
  window.addEventListener('storage', listener); // outra aba recolheu um bloco
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function toggle(id: string): void {
  const next = new Set(snapshot());
  if (!next.delete(id)) next.add(id);
  state = next;
  const raw = JSON.stringify([...next]);
  try {
    window.localStorage.setItem(KEY, raw);
    lastRaw = raw;
    memoryOnly = false;
  } catch {
    memoryOnly = true; // só na memória desta aba
  }
  for (const listener of listeners) listener();
}

export function useCollapsedDepartments(): {
  collapsed: ReadonlySet<string>;
  toggle: (id: string) => void;
} {
  const collapsed = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  return { collapsed, toggle };
}
