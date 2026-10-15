import {
  ACTION_FAILURE_CODES,
  ACTION_KINDS,
  ACTION_STATUSES,
  PROPOSAL_STATUSES,
  REVERT_REFUSALS,
  type ProductActionView,
} from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import {
  ACTION_KIND_LABEL,
  ACTION_STATUS_LABEL,
  failureText,
  PROGRESS_TEXT,
  progressOf,
  REVERT_REFUSAL_TEXT,
  stoppedByDrift,
} from '../lib/publications';

const ID = (n: number) => `0197a5c0-0000-7000-8000-${String(n).padStart(12, '0')}`;
const action = (over: Partial<ProductActionView>): ProductActionView => ({
  id: ID(1),
  proposalId: ID(2),
  kind: 'publish_page',
  status: 'succeeded',
  startedAt: '2026-10-10T12:00:00.000Z',
  finishedAt: '2026-10-10T12:00:03.000Z',
  error: null,
  failureCode: null,
  approvalCode: null,
  snapshot: null,
  revertsActionId: null,
  canRevert: false,
  cannotRevertReason: null,
  ...over,
});

describe('os textos cobrem tudo o que o contrato pode dizer', () => {
  it('todo tipo, estado e motivo de recusa tem texto para o dono', () => {
    for (const kind of ACTION_KINDS) expect(ACTION_KIND_LABEL[kind]).toMatch(/\S/);
    for (const status of ACTION_STATUSES) expect(ACTION_STATUS_LABEL[status]).toMatch(/\S/);
    for (const reason of REVERT_REFUSALS) expect(REVERT_REFUSAL_TEXT[reason]).toMatch(/\S/);
  });

  it('todo código de falha do executor vira uma frase (não o código cru)', () => {
    for (const code of ACTION_FAILURE_CODES) {
      const text = failureText(code);
      expect(text).not.toBe(code);
      expect(text).not.toMatch(/_/); // nada de nome técnico na tela do dono
    }
  });

  it('um código que o Jarvis ainda não conhece (de um executor mais novo) aparece como está', () => {
    expect(failureText('um_codigo_novo')).toBe('um_codigo_novo');
    // E o protótipo do objeto nunca vira "texto".
    expect(failureText('constructor')).toBe('constructor');
    expect(failureText('toString')).toBe('toString');
  });
});

describe('stoppedByDrift (a reversão parou porque a loja foi editada depois da publicação)', () => {
  const original = action({ id: ID(10), startedAt: '2026-10-10T12:00:00.000Z' });
  const attempt = (over: Partial<ProductActionView>) =>
    action({
      id: ID(11),
      kind: 'revert_page',
      status: 'failed',
      failureCode: 'drift',
      revertsActionId: original.id,
      startedAt: '2026-10-10T13:00:00.000Z',
      ...over,
    });

  it('a última tentativa de reverter esta ação falhou por deriva: sim', () => {
    expect(stoppedByDrift(original, [attempt({}), original])).toBe(true);
  });

  it('nenhuma tentativa ainda: não', () => {
    expect(stoppedByDrift(original, [original])).toBe(false);
  });

  it('a tentativa falhou por outro motivo: não', () => {
    expect(stoppedByDrift(original, [attempt({ failureCode: 'snapshot_missing' }), original])).toBe(
      false,
    );
  });

  it('a tentativa é de OUTRA ação: não', () => {
    expect(stoppedByDrift(original, [attempt({ revertsActionId: ID(99) }), original])).toBe(false);
  });

  it('a última tentativa (a mais nova, a primeira da lista) é que vale: se a nova deu certo ou está em andamento, não', () => {
    const newest = attempt({ id: ID(12), status: 'started', failureCode: null });
    const older = attempt({ id: ID(13), startedAt: '2026-10-10T12:30:00.000Z' });
    expect(stoppedByDrift(original, [newest, older, original])).toBe(false);
  });
});

describe('progressOf (o andamento da execução no cartão)', () => {
  it.each([
    ['approved', null, 'waiting'],
    ['allowed', null, 'waiting'],
    ['approved', { status: 'started' }, 'running'],
    ['executing', null, 'running'],
    ['executing', { status: 'started' }, 'running'],
    ['executed', { status: 'succeeded' }, 'done'],
    ['executed', null, 'done'],
    ['failed', { status: 'failed' }, 'failed'],
    ['failed', null, 'failed'],
    ['rolled_back', { status: 'rolled_back' }, 'reverted'],
    ['rolled_back', null, 'reverted'],
    // A ação virou revertida antes de a proposta ser relida: a ação é a verdade mais recente.
    ['executed', { status: 'rolled_back' }, 'reverted'],
  ] as const)('proposta %s com ação %j: %s', (proposal, act, expected) => {
    expect(progressOf(proposal, act)).toBe(expected);
  });

  it.each(['pending_policy', 'awaiting_approval', 'denied', 'rejected', 'expired'] as const)(
    'proposta %s não foi liberada: não há andamento',
    (proposal) => {
      expect(progressOf(proposal, null)).toBeNull();
    },
  );

  it('todo estado de proposta do contrato é tratado (liberada ou sem andamento), e todo andamento tem texto', () => {
    for (const status of PROPOSAL_STATUSES) {
      const state = progressOf(status, null);
      if (state !== null) expect(PROGRESS_TEXT[state]).toMatch(/\S/);
    }
    for (const text of Object.values(PROGRESS_TEXT)) expect(text).toMatch(/\S/);
  });
});
