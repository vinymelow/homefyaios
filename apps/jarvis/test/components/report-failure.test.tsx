// @vitest-environment jsdom
/**
 * "Reportar falha" (M11; ADR-049 §1; T-1105): o botão em toda entrega de agente. O dono escreve o que está errado e envia; a tela manda o alvo, o
 * texto e o canal (`jarvis`; `voice` quando ditou) e mostra o que vai acontecer (o agente refaz agora, ou a próxima versão já leva a queixa).
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportFailure } from '@/components/learning/ReportFailure';
import { json, mockApi, problem, renderWithQuery, resetStore, stubDialog } from './support';

beforeEach(() => {
  resetStore();
  stubDialog();
});
afterEach(() => vi.unstubAllGlobals());

const ID = '0197a5c0-0000-7000-8000-0000000000b1';

function setup(handler: Parameters<typeof mockApi>[0][string]) {
  const api = mockApi({ 'POST /api/feedback': handler });
  const user = userEvent.setup();
  renderWithQuery(
    <ReportFailure kind="retention_draft" id={ID} label="O rascunho v1" testId="draft-winback" />,
  );
  return { api, user };
}

describe('Reportar falha', () => {
  it('envia o alvo, o texto e o canal, e diz o que vai acontecer', async () => {
    const { api, user } = setup(() =>
      json(201, {
        feedbackId: '0197a5c0-0000-7000-8000-0000000000c1',
        agent: 'A9',
        redo: { status: 'queued', detail: 'Pedi uma versão nova ao Redator de Retenção.' },
      }),
    );
    await user.click(screen.getByTestId('report-draft-winback'));
    // O diálogo é carregado no clique (fora da primeira carga).
    const send = await screen.findByTestId('report-send-draft-winback');
    expect(send).toBeDisabled();
    await user.type(screen.getByTestId('report-text-draft-winback'), 'O assunto grita.');
    await user.click(send);
    expect(await screen.findByTestId('report-result-draft-winback')).toHaveTextContent(
      'Anotado. Pedi uma versão nova ao Redator de Retenção.',
    );
    expect(api.to('POST /api/feedback')[0]?.body).toEqual({
      target: { kind: 'retention_draft', id: ID },
      text: 'O assunto grita.',
      channel: 'jarvis',
    });
  });

  it('a recusa da API aparece no diálogo, que continua aberto', async () => {
    const { user } = setup(() =>
      problem(404, 'feedback.target_not_found', 'Não achei essa entrega para reportar.'),
    );
    await user.click(screen.getByTestId('report-draft-winback'));
    await user.type(await screen.findByTestId('report-text-draft-winback'), 'Está errado.');
    await user.click(screen.getByTestId('report-send-draft-winback'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não achei essa entrega para reportar.',
    );
    expect(screen.getByTestId('report-dialog-draft-winback')).toBeInTheDocument();
  });
});
