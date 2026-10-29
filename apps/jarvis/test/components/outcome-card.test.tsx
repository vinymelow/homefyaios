// @vitest-environment jsdom
/**
 * O cartão de um resultado terminal (M12; ADR-054 ponto 6) e as imagens no cartão de publicar (a porta 3 unida à porta 4): o que o dono lê
 * para responder, só texto (INV-004).
 */
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionCardView } from '@/components/decisions/DecisionCardView';
import { approvalCard, json, mockApi, renderWithQuery, resetStore, uid } from './support';

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

describe('o cartão do resultado terminal', () => {
  it('mostra qual agente parou, a pergunta, o que falta e o caminho do produto; a ação é só de aprovação', async () => {
    const card = approvalCard({
      shortCode: 300,
      actionType: 'product.resolve_outcome',
      summary: {
        kind: 'outcome',
        outcome: 'NEEDS_DATA',
        agent: 'A1',
        message: 'Falta: unit_cost (só você informa).',
        missing: ['unit_cost: só você informa', 'Vale testar?'],
        department: 'research',
        runId: uid(),
      },
    });
    mockApi({ 'GET /api/approvals/300': () => json(200, card) });
    renderWithQuery(<DecisionCardView code={300} />);
    expect(await screen.findByTestId('decision-title')).toHaveTextContent(
      'Resolver o que travou o produto',
    );
    const summary = screen.getByTestId('outcome-summary');
    expect(summary).toHaveTextContent('Falta um dado que só você dá');
    expect(summary).toHaveTextContent('A1 parou o fluxo');
    expect(within(summary).getByTestId('outcome-message')).toHaveTextContent('Falta: unit_cost');
    expect(within(summary).getAllByRole('listitem')).toHaveLength(2);
    expect(within(summary).getByTestId('outcome-product-link')).toHaveAttribute(
      'href',
      `/pipeline/${card.product?.id}`,
    );
    expect(screen.getByTestId('decision-approve')).toBeInTheDocument();
  });

  it('aprovado: diz que a execução foi pedida de novo e leva à aba Execuções', async () => {
    const card = approvalCard({
      shortCode: 301,
      status: 'approved',
      decision: 'approve',
      decidedAt: '2026-10-29T12:00:00.000Z',
      decidedVia: 'jarvis',
      actionType: 'product.resolve_outcome',
      summary: {
        kind: 'outcome',
        outcome: 'KIT_ONLY',
        agent: 'A1',
        message: 'Piso de preço: US$ 8,90.',
        missing: [],
        department: 'research',
        runId: uid(),
      },
    });
    mockApi({ 'GET /api/approvals/301': () => json(200, card) });
    renderWithQuery(<DecisionCardView code={301} />);
    expect(await screen.findByTestId('decision-status')).toHaveTextContent(
      'Aprovada: a execução vai rodar de novo',
    );
    expect(screen.getByTestId('outcome-retried')).toBeInTheDocument();
    expect(screen.getByTestId('outcome-run-link')).toHaveAttribute(
      'href',
      `/pipeline/${card.product?.id}?aba=execucoes`,
    );
    expect(screen.queryByTestId('execution')).toBeNull();
  });
});

describe('as imagens no cartão de publicar (M12)', () => {
  const asset = {
    id: uid(),
    slot: 'v1',
    kind: 'image' as const,
    section: 'benefits',
    purpose: 'O produto em uso.',
    alt: 'Escorredor na pia',
    width: 1024,
    height: 1024,
    provenance: 'ai_generated' as const,
    referenceUrl: 'https://supplier.example/img/rack-1.jpg',
    costUsdMicros: 80_000,
  };

  it('lista as imagens que entram com a página, só leitura, com a proveniência em texto', async () => {
    const card = approvalCard({ shortCode: 302 });
    if (card.summary.kind === 'publish_page') card.summary.assets = [asset];
    mockApi({ 'GET /api/approvals/302': () => json(200, card) });
    renderWithQuery(<DecisionCardView code={302} />);
    const section = await screen.findByTestId('publish-assets');
    expect(section).toHaveTextContent('Imagens que entram com a página (1)');
    expect(within(section).getByTestId('asset-provenance')).toHaveTextContent('Gerada por IA');
    expect(within(section).queryByRole('checkbox')).toBeNull();
  });

  it('sem imagens: diz que a página segue só com as fotos do produto', async () => {
    const card = approvalCard({ shortCode: 303 });
    mockApi({ 'GET /api/approvals/303': () => json(200, card) });
    renderWithQuery(<DecisionCardView code={303} />);
    expect(await screen.findByTestId('publish-assets-none')).toBeInTheDocument();
  });
});
