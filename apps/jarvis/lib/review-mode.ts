/**
 * O modo revisão (§13.5; ADR-041 ponto 13): um vídeo por vez, em tela cheia, com atalhos de teclado e botões grandes no celular.
 * Critério do M5: revisar 15 vídeos em menos de 5 minutos, só com o teclado ou no celular. Este módulo é a parte PURA (a fila, o que
 * cada tecla quer dizer e a contagem); o componente cuida do vídeo, da rede e da tela. Nada aqui decide pelo dono: uma tecla só
 * escolhe uma intenção, e quem grava é a Alfred (que confere o estado do vídeo de novo, INV-011).
 */
import type { ReviewReason } from '@homefy/contracts';
import { REVIEW_REASON_ORDER } from './creatives';

/** O que aconteceu com a decisão de um vídeo. `sending` conta como decidido: a tela já seguiu em frente. */
export type Outcome =
  | { kind: 'sending' }
  | { kind: 'approved' }
  | { kind: 'rejected' }
  | { kind: 'error'; message: string };
export type Outcomes = Readonly<Record<string, Outcome>>;

const isDecided = (outcome: Outcome | undefined): boolean =>
  outcome !== undefined && outcome.kind !== 'error';

/**
 * O índice do próximo vídeo ainda sem decisão depois de `from` (os pulados e os que deram erro voltam, na ordem); `null` se não
 * resta nenhum. Se só resta o próprio `from`, devolve `from`.
 */
export function nextUndecided(
  queue: readonly string[],
  outcomes: Outcomes,
  from: number,
): number | null {
  for (let step = 1; step <= queue.length; step += 1) {
    const index = (from + step) % queue.length;
    const id = queue[index];
    if (id !== undefined && !isDecided(outcomes[id])) return index;
  }
  return null;
}

export interface Tally {
  approved: number;
  rejected: number;
  sending: number;
  errors: number;
  /** Ainda sem decisão (os pulados também). */
  pending: number;
}

export function tally(queue: readonly string[], outcomes: Outcomes): Tally {
  const result: Tally = { approved: 0, rejected: 0, sending: 0, errors: 0, pending: 0 };
  for (const id of queue) {
    const outcome = outcomes[id];
    if (outcome === undefined) result.pending += 1;
    else if (outcome.kind === 'approved') result.approved += 1;
    else if (outcome.kind === 'rejected') result.rejected += 1;
    else if (outcome.kind === 'sending') result.sending += 1;
    else result.errors += 1;
  }
  return result;
}

export type Intent =
  | { kind: 'approve' }
  | { kind: 'startReject' }
  | { kind: 'confirmReject' }
  | { kind: 'cancelReject' }
  | { kind: 'toggleReason'; reason: ReviewReason }
  | { kind: 'skip' }
  | { kind: 'back' }
  | { kind: 'togglePlay' }
  | { kind: 'toggleMute' }
  | { kind: 'help' };

/**
 * O que uma tecla quer dizer. Enquanto o dono escolhe os motivos da rejeição (`rejecting`), SÓ valem os números, Enter e Esc: um `A`
 * sem querer não aprova o que ele estava rejeitando. Com Ctrl, Cmd ou Alt a tecla é do navegador, nunca do modo revisão.
 */
export function intentForKey(
  event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean },
  rejecting: boolean,
): Intent | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const { key } = event;
  if (rejecting) {
    if (key === 'Enter') return { kind: 'confirmReject' };
    if (key === 'Escape') return { kind: 'cancelReject' };
    const reason = /^[1-5]$/.test(key) ? REVIEW_REASON_ORDER[Number(key) - 1] : undefined;
    return reason === undefined ? null : { kind: 'toggleReason', reason };
  }
  switch (key) {
    case 'a':
    case 'A':
      return { kind: 'approve' };
    case 'r':
    case 'R':
      return { kind: 'startReject' };
    case 's':
    case 'S':
    case 'ArrowRight':
      return { kind: 'skip' };
    case 'ArrowLeft':
      return { kind: 'back' };
    case ' ':
      return { kind: 'togglePlay' };
    case 'm':
    case 'M':
      return { kind: 'toggleMute' };
    case '?':
      return { kind: 'help' };
    default:
      return null;
  }
}

/** As teclas, para o painel de ajuda e para o leitor de tela. */
export const SHORTCUTS: readonly { keys: string; meaning: string }[] = [
  { keys: 'A', meaning: 'aprova o vídeo e passa ao próximo' },
  { keys: 'R', meaning: 'rejeita: escolha os motivos com 1 a 5 e confirme com Enter (Esc volta)' },
  { keys: 'S ou →', meaning: 'pula para o próximo sem decidir' },
  { keys: '←', meaning: 'volta ao vídeo anterior' },
  { keys: 'Espaço', meaning: 'toca ou pausa' },
  { keys: 'M', meaning: 'liga ou desliga o som' },
  { keys: '?', meaning: 'mostra ou esconde estas teclas' },
  { keys: 'Esc', meaning: 'fecha a revisão (o que você decidiu já está gravado)' },
];
