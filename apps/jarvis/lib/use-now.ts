'use client';

/**
 * O "agora" do navegador, atualizado a cada 30 s, para as contagens regressivas. Um único relógio serve a tela inteira
 * (cada cartão da lista assina o mesmo), e ele só corre enquanto alguém está olhando. `useSyncExternalStore` evita chamar
 * `Date.now()` durante a renderização (a renderização precisa ser pura).
 */
import { useSyncExternalStore } from 'react';

const TICK_MS = 30_000;

let current = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  current = Date.now(); // ninguém assinava, então o valor pode estar velho
  timer ??= setInterval(() => {
    current = Date.now();
    for (const notify of listeners) notify();
  }, TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** No servidor não há relógio útil: as telas de decisão só desenham depois que a API responde, já no navegador. */
export const useNow = (): number =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => 0,
  );
