// @vitest-environment jsdom
/**
 * A tela Agentes (M11; ADR-049 §6 e §7; T-1108, T-1109) no Jarvis: um cartão por agente; a ficha com as ferramentas lidas do código, o que o agente
 * não tem, a recusa de desativar dizendo o playbook; "Pedir mudança" manda o texto ao Instrutor; a mudança proposta aparece como o cartão
 * "Aplicar esta mudança?"; num agente criado, "Rodar" manda a pergunta e a nota aparece nas entregas.
 */
import type { StudioAgentDetail, StudioAgentsResponse } from '@homefy/contracts/studio';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentDetailView } from '@/components/agents/AgentDetailView';
import { AgentsHome } from '@/components/agents/AgentsHome';
import { json, mockApi, renderWithQuery, resetStore } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const REVISION = '0197a5c0-0000-7000-8000-0000000000e1';
const TASK = '0197a5c0-0000-7000-8000-0000000000e2';
const REQUEST = '0197a5c0-0000-7000-8000-0000000000e3';
const cost = { tasks30d: 2, costUsdMicros30d: 81_000, costUsdMicrosTotal: 81_000 };

const list: StudioAgentsResponse = {
  items: [
    {
      id: 'A1',
      origin: 'package',
      name: 'Analista de Produto',
      slug: 'product-analyst',
      summary: 'Transforma o link do fornecedor em fatos.',
      status: 'active',
      lessons: 1,
      pending: 0,
      cost,
      lastTaskAt: null,
    },
    {
      id: 'U01',
      origin: 'custom',
      name: 'Resumo de ofertas',
      slug: 'resumo-ofertas',
      summary: 'Resume as ofertas ativas.',
      status: 'disabled',
      lessons: 0,
      pending: 0,
      cost,
      lastTaskAt: null,
    },
  ],
  pendingCreates: [],
  buildRequests: [],
};

const detail = (over: Partial<StudioAgentDetail> = {}): StudioAgentDetail => ({
  id: 'A1',
  origin: 'package',
  name: 'Analista de Produto',
  slug: 'product-analyst',
  file: '.claude/agents/a1-product-analyst.md',
  description: 'Homefy Product Analyst (A1).',
  summary: 'Transforma o link do fornecedor em fatos.',
  triggers: ['Você envia um produto (PLB-SALES-001, passo 1)'],
  status: 'active',
  statusSince: null,
  model: 'sonnet',
  outputContract: 'IntelBrief',
  tools: [{ name: 'fetch_page', label: 'Lê uma página pública', builtin: false }],
  lacks: ['Credencial de escrita (Shopify, Meta, Klaviyo, WhatsApp, vídeo): só o executor tem'],
  skills: ['fact-extraction'],
  knowledge: ['knowledge/ops/shipping_policy.md'],
  playbooks: ['PLB-SALES-001'],
  disable: { allowed: false, reason: 'O PLB-SALES-001 depende do A1.' },
  lessons: [],
  pending: [
    {
      id: REVISION,
      agent: 'A1',
      kind: 'edit',
      scope: 'agent',
      scopeRef: null,
      rule: null,
      ownerSummary: 'Mudar o A1: notas mais curtas.',
      changes: [
        {
          path: '.claude/agents/a1-product-analyst.md',
          before: '',
          after: '- Owner change request: notas mais curtas.',
        },
      ],
      testCase: null,
      newAgent: null,
      revertsRevisionId: null,
      status: 'proposed',
      reason: null,
      createdAt: '2026-10-29T12:00:00.000Z',
      decidedAt: null,
      cardCode: 41,
    },
  ],
  revisions: [],
  buildRequests: [],
  tasks: [],
  cost,
  runnable: false,
  ...over,
});

describe('AgentsHome', () => {
  it('um cartão por agente, com o estado; "Criar agente" abre o pedido ao Instrutor', async () => {
    const api = mockApi({
      'GET /api/agents': () => json(200, list),
      'POST /api/agents/requests': () =>
        json(202, { requestId: REQUEST, detail: 'Pedido ao Instrutor.' }),
    });
    renderWithQuery(<AgentsHome />);
    const grid = await screen.findByTestId('agents-grid');
    expect(within(grid).getByTestId('agent-card-A1')).toHaveAttribute('href', '/agentes/A1');
    expect(within(grid).getByTestId('agent-status-U01')).toHaveTextContent('Desativado');

    await userEvent.click(screen.getByTestId('create-open'));
    await userEvent.type(screen.getByTestId('create-text'), 'Um agente que resume as ofertas');
    await userEvent.click(screen.getByTestId('create-send'));
    expect(await screen.findByTestId('create-result')).toHaveTextContent('Pedido ao Instrutor.');
    expect(api.to('POST /api/agents/requests')[0]?.body).toEqual({
      text: 'Um agente que resume as ofertas',
      channel: 'jarvis',
    });
  });
});

describe('AgentDetailView', () => {
  it('a ficha: ferramentas lidas do código, o que não tem, e a recusa de desativar dizendo o playbook', async () => {
    mockApi({ 'GET /api/agents/A1': () => json(200, detail()) });
    renderWithQuery(<AgentDetailView id="A1" />);
    expect(await screen.findByTestId('agent-name')).toHaveTextContent('Analista de Produto');
    expect(screen.getByTestId('agent-tools')).toHaveTextContent('fetch_page');
    expect(screen.getByTestId('agent-lacks')).toHaveTextContent('Credencial de escrita');
    expect(screen.getByTestId('disable-refused')).toHaveTextContent('PLB-SALES-001');
    expect(screen.queryByTestId('disable')).toBeNull();
  });

  it('"Pedir mudança" manda o texto; a mudança proposta é o cartão "Aplicar esta mudança?"', async () => {
    const api = mockApi({
      'GET /api/agents/A1': () => json(200, detail()),
      'POST /api/agents/A1/requests': () =>
        json(202, { requestId: REQUEST, detail: 'Pedido ao Instrutor.' }),
    });
    renderWithQuery(<AgentDetailView id="A1" />);
    const card = await screen.findByTestId('pending-revision');
    expect(within(card).getByTestId('lesson-question')).toHaveTextContent('Aplicar esta mudança?');
    expect(within(card).getByTestId('lesson-changes')).toHaveTextContent('notas mais curtas');

    await userEvent.type(screen.getByTestId('request-text'), 'Notas mais curtas.');
    await userEvent.click(screen.getByTestId('request-send'));
    expect(await screen.findByTestId('request-result')).toHaveTextContent('Pedido ao Instrutor.');
    expect(api.to('POST /api/agents/A1/requests')[0]?.body).toEqual({
      text: 'Notas mais curtas.',
      channel: 'jarvis',
    });
  });

  it('num agente criado, "Rodar" manda a pergunta e a nota aparece nas entregas', async () => {
    const custom = detail({
      id: 'U01',
      origin: 'custom',
      name: 'Resumo de ofertas',
      playbooks: [],
      disable: { allowed: true, reason: null },
      pending: [],
      runnable: true,
      tasks: [
        {
          id: TASK,
          status: 'succeeded',
          createdAt: '2026-10-29T12:00:00.000Z',
          finishedAt: '2026-10-29T12:00:02.000Z',
          costUsdMicros: 9_000,
          model: 'sonnet',
          product: null,
          label: 'Rodar',
          question: 'O que está ativo?',
          note: {
            title: 'Sobre: O que está ativo?',
            findings: [{ statement: 'Fase de hoje: outono.', evidence: ['get_calendar'] }],
            recommendation: null,
            data_gaps: [],
            owner_note: ['Linha 1', 'Linha 2', 'Linha 3'],
          },
          proposal: null,
          cardCode: null,
          error: null,
        },
      ],
    });
    const api = mockApi({
      'GET /api/agents/U01': () => json(200, custom),
      'POST /api/agents/U01/run': () => json(202, { requestId: REQUEST, detail: 'Rodando.' }),
    });
    renderWithQuery(<AgentDetailView id="U01" />);
    expect(await screen.findByTestId('agent-task-note')).toHaveTextContent(
      'Sobre: O que está ativo?',
    );
    await userEvent.type(screen.getByTestId('run-question'), 'E amanhã?');
    await userEvent.click(screen.getByTestId('run-send'));
    expect(await screen.findByTestId('run-result')).toHaveTextContent('Rodando.');
    expect(api.to('POST /api/agents/U01/run')[0]?.body).toEqual({ question: 'E amanhã?' });
    expect(screen.getByTestId('disable')).toHaveTextContent('Desativar');
  });
});
