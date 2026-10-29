// @vitest-environment jsdom
/**
 * O cartão "Aprender isto?" (M11; ADR-049 §3; T-1106) no Jarvis: a lição curta com o diff e o caso de teste; "1 Sim" aplica pela rota da revisão
 * (com a passkey; a Alfred roda a regressão antes); "3 Ajustar" manda o que mudar; quando a regressão segura, a tela diz qual caso (T-1107).
 */
import type { ApprovalCard } from '@homefy/contracts';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionCardView } from '@/components/decisions/DecisionCardView';
import { approvalCard, json, mockApi, renderWithQuery, resetStore } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const CODE = 77;
const REVISION = '0197a5c0-0000-7000-8000-0000000000d1';

const lessonCard = (over: Partial<ApprovalCard> = {}): ApprovalCard =>
  approvalCard({
    shortCode: CODE,
    actionType: 'agent.apply_revision',
    strongRequired: true,
    rationale: 'Aprender: nada de urgência. Vale para todo o A9.',
    summary: {
      kind: 'agent_revision',
      revisionId: REVISION,
      agent: 'A9',
      revisionKind: 'lesson',
      scope: 'agent',
      scopeRef: null,
      rule: 'Nada de urgência no assunto.',
      ownerSummary: 'Aprender: nada de urgência. Vale para todo o A9.',
      changes: [
        {
          path: '.claude/agents/a9-retention-writer.md',
          before: '',
          after: '- Owner lesson: no urgency in subjects.',
        },
      ],
      testCase: { input: 'Winback email', mustNot: 'Uses urgency', expected: 'Calm subject' },
      revertsRevisionId: null,
      decision: null,
      regression: null,
    },
    ...over,
  });

const decided = (over: Record<string, unknown> = {}) => ({
  revisionId: REVISION,
  outcome: 'applied',
  reason: null,
  failedCase: null,
  undoRevisionId: null,
  ...over,
});

describe('o cartão "Aprender isto?"', () => {
  it('mostra a lição, o diff e o caso; 1 Sim aplica pela rota da revisão', async () => {
    const api = mockApi({
      [`GET /api/approvals/${CODE}`]: () => json(200, lessonCard()),
      [`POST /api/agents/revisions/${REVISION}/approve`]: () => json(200, decided()),
    });
    const user = userEvent.setup();
    renderWithQuery(<DecisionCardView code={CODE} />);
    expect(await screen.findByTestId('lesson-rule')).toHaveTextContent(
      'Nada de urgência no assunto.',
    );
    expect(screen.getByTestId('lesson-changes')).toHaveTextContent(
      '+ - Owner lesson: no urgency in subjects.',
    );
    expect(screen.getByTestId('lesson-test')).toHaveTextContent('Uses urgency');
    expect(screen.queryByTestId('decision-approve')).toBeNull(); // o painel genérico não aparece
    await user.click(screen.getByTestId('lesson-approve'));
    expect(await screen.findByTestId('lesson-outcome')).toHaveAttribute('data-outcome', 'applied');
    expect(api.to(`POST /api/agents/revisions/${REVISION}/approve`)).toHaveLength(1);
  });

  it('a regressão segura: a tela diz o caso que voltaria a falhar', async () => {
    mockApi({
      [`GET /api/approvals/${CODE}`]: () => json(200, lessonCard()),
      [`POST /api/agents/revisions/${REVISION}/approve`]: () =>
        json(
          200,
          decided({
            outcome: 'regression',
            reason: 'Não apliquei.',
            failedCase: {
              caseId: '0197a5c0-0000-7000-8000-0000000000d2',
              input: 'Abandoned cart email',
              mustNot: 'Promises delivery in 2 days',
            },
          }),
        ),
    });
    const user = userEvent.setup();
    renderWithQuery(<DecisionCardView code={CODE} />);
    await user.click(await screen.findByTestId('lesson-approve'));
    const outcome = await screen.findByTestId('lesson-outcome');
    expect(outcome).toHaveAttribute('data-outcome', 'regression');
    expect(outcome).toHaveTextContent('Abandoned cart email');
  });

  it('3 Ajustar manda o que mudar', async () => {
    const api = mockApi({
      [`GET /api/approvals/${CODE}`]: () => json(200, lessonCard()),
      [`POST /api/agents/revisions/${REVISION}/reject`]: () =>
        json(200, decided({ outcome: 'adjusting' })),
    });
    const user = userEvent.setup();
    renderWithQuery(<DecisionCardView code={CODE} />);
    await user.click(await screen.findByTestId('lesson-adjust'));
    await user.type(screen.getByTestId('lesson-adjust-text'), 'Só na reconquista.');
    await user.click(screen.getByTestId('lesson-adjust-send'));
    expect(await screen.findByTestId('lesson-outcome')).toHaveAttribute(
      'data-outcome',
      'adjusting',
    );
    expect(api.to(`POST /api/agents/revisions/${REVISION}/reject`)[0]?.body).toEqual({
      adjust: 'Só na reconquista.',
    });
  });
});
