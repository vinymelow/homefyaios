/**
 * O modo revisão (§13.5): a fila, a contagem e o que cada tecla quer dizer. Funções puras. O que importa é que NENHUMA tecla decida
 * sem querer: enquanto o dono escolhe os motivos da rejeição, `A` não aprova; com Ctrl/Cmd/Alt a tecla é do navegador.
 */
import { describe, expect, it } from 'vitest';
import { intentForKey, nextUndecided, SHORTCUTS, tally, type Outcomes } from '@/lib/review-mode';

const queue = ['v1', 'v2', 'v3', 'v4'];
const key = (k: string, mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean } = {}) => ({
  key: k,
  ...mods,
});

describe('nextUndecided', () => {
  it('o próximo sem decisão, depois do atual', () => {
    expect(nextUndecided(queue, {}, 0)).toBe(1);
    expect(nextUndecided(queue, { v2: { kind: 'sending' } }, 0)).toBe(2);
  });

  it('volta ao começo para os pulados e para os que deram erro', () => {
    const outcomes: Outcomes = {
      v2: { kind: 'approved' },
      v3: { kind: 'rejected' },
      v4: { kind: 'sending' },
    };
    expect(nextUndecided(queue, outcomes, 3)).toBe(0);
    expect(nextUndecided(queue, { ...outcomes, v1: { kind: 'error', message: 'x' } }, 3)).toBe(0);
  });

  it('se só resta o próprio vídeo, devolve ele; se não resta nenhum, nulo', () => {
    const decided: Outcomes = {
      v2: { kind: 'approved' },
      v3: { kind: 'approved' },
      v4: { kind: 'approved' },
    };
    expect(nextUndecided(queue, decided, 0)).toBe(0);
    expect(nextUndecided(queue, { ...decided, v1: { kind: 'approved' } }, 0)).toBeNull();
    expect(nextUndecided([], {}, 0)).toBeNull();
  });
});

describe('tally', () => {
  it('conta cada desfecho, e o que ainda não tem decisão (os pulados também)', () => {
    expect(
      tally(queue, {
        v1: { kind: 'approved' },
        v2: { kind: 'rejected' },
        v3: { kind: 'sending' },
      }),
    ).toEqual({ approved: 1, rejected: 1, sending: 1, errors: 0, pending: 1 });
    expect(tally(queue, { v1: { kind: 'error', message: 'mudou' } })).toMatchObject({
      errors: 1,
      pending: 3,
    });
  });
});

describe('intentForKey', () => {
  it.each([
    ['a', 'approve'],
    ['A', 'approve'],
    ['r', 'startReject'],
    ['R', 'startReject'],
    ['s', 'skip'],
    ['ArrowRight', 'skip'],
    ['ArrowLeft', 'back'],
    [' ', 'togglePlay'],
    ['m', 'toggleMute'],
    ['?', 'help'],
  ])('a tecla %s quer dizer %s', (pressed, kind) => {
    expect(intentForKey(key(pressed), false)).toEqual({ kind });
  });

  it('teclas que o modo não usa não fazem nada', () => {
    for (const pressed of ['x', 'Enter', 'Tab', '1', 'ArrowUp']) {
      expect(intentForKey(key(pressed), false), pressed).toBeNull();
    }
  });

  it('escolhendo os motivos: 1 a 5 marcam, Enter confirma, Esc volta; o resto é ignorado (A não aprova)', () => {
    expect(intentForKey(key('1'), true)).toEqual({ kind: 'toggleReason', reason: 'wrong_product' });
    expect(intentForKey(key('2'), true)).toEqual({
      kind: 'toggleReason',
      reason: 'illegible_text',
    });
    expect(intentForKey(key('3'), true)).toEqual({ kind: 'toggleReason', reason: 'claim' });
    expect(intentForKey(key('4'), true)).toEqual({
      kind: 'toggleReason',
      reason: 'artificial_look',
    });
    expect(intentForKey(key('5'), true)).toEqual({ kind: 'toggleReason', reason: 'other' });
    expect(intentForKey(key('Enter'), true)).toEqual({ kind: 'confirmReject' });
    expect(intentForKey(key('Escape'), true)).toEqual({ kind: 'cancelReject' });
    for (const pressed of ['a', 'A', 'r', 's', ' ', '0', '6', 'ArrowRight']) {
      expect(intentForKey(key(pressed), true), pressed).toBeNull();
    }
  });

  it('com Ctrl, Cmd ou Alt a tecla é do navegador (Ctrl+R recarrega, não rejeita)', () => {
    for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(intentForKey(key('r', mods), false)).toBeNull();
      expect(intentForKey(key('a', mods), false)).toBeNull();
      expect(intentForKey(key('1', mods), true)).toBeNull();
    }
  });

  it('as teclas anunciadas na ajuda são as que o modo entende', () => {
    expect(SHORTCUTS.map((shortcut) => shortcut.keys)).toEqual([
      'A',
      'R',
      'S ou →',
      '←',
      'Espaço',
      'M',
      '?',
      'Esc',
    ]);
  });
});
