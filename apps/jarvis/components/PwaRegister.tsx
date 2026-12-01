'use client';

/**
 * Registra o service worker do app instalado (ADR-065). Só em produção: em desenvolvimento um worker antigo atrapalha o recarregamento.
 * O worker só guarda a tela "sem conexão"; nenhum dado da operação passa por ele.
 */
import { useEffect } from 'react';

export function PwaRegister(): null {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Sem worker o Jarvis continua funcionando; só não há a tela sem conexão.
    });
  }, []);
  return null;
}
