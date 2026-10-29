// @vitest-environment jsdom
/**
 * A aba System Control (M12; ADR-054 ponto 1): sete blocos na ordem do caminho do produto, os números formatados pela Alfred ("sem dados" quando
 * `null`, INV-011), os cartões abertos com Aprovar, Rejeitar e Adiar (a mesma mutação da tela Decisões), e a vista que cada bloco abre.
 */
import {
  DEPARTMENT_IDS,
  DEPARTMENT_LABEL,
  type ApprovalCard,
  type DepartmentsResponse,
} from '@homefy/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SystemControl } from '@/components/system-control/SystemControl';
import { useJarvisStore } from '@/lib/store';
import { approvalCard, json, mockApi, renderWithQuery, resetStore } from './support';

beforeEach(() => {
  resetStore();
  useJarvisStore.setState({ connection: 'live' });
});
afterEach(() => vi.unstubAllGlobals());

const NOW = '2026-10-29T12:00:00.000Z';

function departments(
  cards: Partial<Record<(typeof DEPARTMENT_IDS)[number], ApprovalCard[]>> = {},
): DepartmentsResponse {
  return {
    generatedAt: NOW,
    departments: DEPARTMENT_IDS.map((id) => ({
      id,
      name: DEPARTMENT_LABEL[id].name,
      short: DEPARTMENT_LABEL[id].short,
      numbers:
        id === 'ads_test'
          ? [
              {
                key: 'spend',
                label: 'Gasto (7 dias)',
                value: 'US$ 42,00',
                compare: { label: 'vs. 7 dias antes', delta: '+US$ 2,00' },
              },
              { key: 'cpa', label: 'CPA', value: null },
            ]
          : [{ key: 'x', label: 'Algo', value: '3' }],
      cards: cards[id] ?? [],
      updatedAt: NOW,
    })),
  };
}

const serve = (data: DepartmentsResponse, extra: Record<string, () => Response> = {}) =>
  mockApi({ 'GET /api/departments': () => json(200, data), ...extra });

describe('System Control', () => {
  it('mostra os sete blocos na ordem, cada um com o nome, a vista para abrir e os números; "sem dados" quando o número é nulo', async () => {
    serve(departments());
    renderWithQuery(<SystemControl />);
    const blocks = await screen.findAllByTestId('sc-department');
    expect(blocks.map((b) => b.getAttribute('data-department'))).toEqual([...DEPARTMENT_IDS]);
    const ads = blocks.find((b) => b.getAttribute('data-department') === 'ads_test')!;
    expect(within(ads).getByRole('heading', { level: 2 })).toHaveTextContent('Ads teste');
    expect(within(ads).getByTestId('sc-open-view')).toHaveAttribute('href', '/anuncios');
    const numbers = within(ads).getAllByTestId('sc-number');
    expect(numbers[0]).toHaveTextContent('US$ 42,00');
    expect(numbers[0]).toHaveTextContent('+US$ 2,00');
    expect(numbers[1]).toHaveTextContent('sem dados');
    expect(numbers[1]).toHaveAttribute('data-empty', 'true');
    expect(within(ads).getByTestId('sc-no-cards')).toBeInTheDocument();
  });

  it('um cartão de entrega aparece no bloco do departamento com Aprovar, Ajustar e Adiar (nunca Rejeitar, ADR-055 §2); aprovar arma, confirma e envia a MESMA rota das Decisões', async () => {
    const card = approvalCard({ actionType: 'shopify.publish_page', shortCode: 214 });
    const api = serve(departments({ page_builder: [card] }), {
      'POST /api/approvals/214/decision': () =>
        json(200, {
          outcome: 'approved',
          shortCode: 214,
          proposalId: card.proposalId,
          proposalStatus: 'approved',
          expiresAt: card.expiresAt,
          reason: null,
          ruleIds: ['POL-PAGE-001'],
        }),
    });
    const user = userEvent.setup();
    renderWithQuery(<SystemControl />);
    const block = (await screen.findAllByTestId('sc-department')).find(
      (b) => b.getAttribute('data-department') === 'page_builder',
    )!;
    const row = within(block).getByTestId('sc-card');
    expect(row).toHaveAttribute('data-code', '214');
    expect(row).toHaveTextContent('Publicar a página do produto');
    expect(within(row).getByTestId('sc-defer')).toBeEnabled();
    // Entrega: não há Rejeitar; no lugar dele, "Ajustar" (o caminho de "Reportar falha").
    expect(within(row).queryByTestId('sc-reject')).toBeNull();
    expect(within(row).getByTestId('report-sc-214')).toBeInTheDocument();

    await user.click(within(row).getByTestId('sc-approve'));
    expect(api.to('POST /api/approvals/214/decision')).toHaveLength(0); // armar não decide
    const confirm = within(row).getByTestId('sc-confirm');
    expect(confirm).toHaveTextContent('Confirmar aprovação');
    await user.click(confirm);
    const [sent] = api.to('POST /api/approvals/214/decision');
    expect(sent?.body).toEqual({ decision: 'approve', note: '' });
    expect(sent?.headers['Idempotency-Key'] ?? sent?.headers['idempotency-key']).toBeTruthy();
  });

  it('a aprovação anulada pela política aparece como aviso, e "Voltar" desarma sem enviar', async () => {
    const card = approvalCard({ actionType: 'video.generate', shortCode: 215, defersLeft: 0 });
    const api = serve(departments({ generate_2: [card] }), {
      'POST /api/approvals/215/decision': () =>
        json(200, {
          outcome: 'voided',
          shortCode: 215,
          proposalId: card.proposalId,
          proposalStatus: 'denied',
          expiresAt: card.expiresAt,
          reason: 'O teto do dia foi atingido.',
          ruleIds: ['LIM-AI-DAILY'],
        }),
    });
    const user = userEvent.setup();
    renderWithQuery(<SystemControl />);
    const row = await screen.findByTestId('sc-card');
    expect(within(row).getByTestId('sc-defer')).toBeDisabled(); // sem adiamentos sobrando
    await user.click(within(row).getByTestId('sc-reject'));
    await user.click(within(row).getByTestId('sc-cancel'));
    expect(api.to('POST /api/approvals/215/decision')).toHaveLength(0);
    await user.click(within(row).getByTestId('sc-approve'));
    await user.click(within(row).getByTestId('sc-confirm'));
    expect(await within(row).findByTestId('sc-notice')).toHaveTextContent('Anulada pela política');
  });

  it('cartões com escolha (concorrentes, imagens) mandam ao cartão inteiro; o de resultado terminal mostra a pergunta', async () => {
    const competitors = approvalCard({
      actionType: 'research.approve_competitors',
      summary: {
        kind: 'competitor_set',
        candidatesArtifactId: approvalCard().proposalId,
        competitors: [],
      },
    });
    const outcome = approvalCard({
      actionType: 'product.resolve_outcome',
      summary: {
        kind: 'outcome',
        outcome: 'ASK_OWNER',
        agent: 'A1',
        message: 'Perguntas: 1) Vale testar com nota 67?',
        missing: ['Vale testar com nota 67?'],
        department: 'research',
        runId: approvalCard().proposalId,
      },
    });
    serve(departments({ research: [competitors, outcome] }));
    renderWithQuery(<SystemControl />);
    const rows = await screen.findAllByTestId('sc-card');
    expect(within(rows[0]!).getByTestId('sc-open-card')).toHaveAttribute(
      'href',
      `/decisions/${competitors.shortCode}`,
    );
    expect(within(rows[0]!).queryByTestId('sc-approve')).toBeNull();
    expect(within(rows[1]!).getByTestId('sc-outcome')).toHaveTextContent(
      'Vale testar com nota 67?',
    );
    expect(within(rows[1]!).getByTestId('sc-approve')).toBeInTheDocument();
  });

  it('com a conexão em tempo real caída as respostas ficam desativadas (§12.2)', async () => {
    useJarvisStore.setState({ connection: 'stale' });
    serve(departments({ page_builder: [approvalCard()] }));
    renderWithQuery(<SystemControl />);
    const row = await screen.findByTestId('sc-card');
    expect(within(row).getByTestId('sc-approve')).toBeDisabled();
    expect(screen.getByTestId('stale-banner')).toBeInTheDocument();
  });
});
