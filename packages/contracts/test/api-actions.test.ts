/**
 * Os DTOs do M3 (publicar, reverter e reescrever; IMPLEMENTATION.md §11.2): o Jarvis e a API importam os mesmos tipos, então o
 * contrato é conferido aqui, dos dois lados.
 */
import { describe, expect, it } from 'vitest';
import {
  ACTION_FAILURE_CODES,
  ACTION_KINDS,
  ACTION_STATUSES,
  ActionRollbackRequest,
  ActionRollbackResponse,
  ProductActionView,
  ProductActions,
  ProductRewriteRequest,
  ProductRewriteResponse,
  ProductStorePage,
  REVERT_REFUSALS,
  StorePageQuery,
} from '../src';

const ID = '0190a7b0-0000-7000-8000-000000000001';
const AT = '2026-10-15T12:00:00.000Z';

describe('reverter', () => {
  it('`force` é falso por padrão e é a única chave aceita', () => {
    expect(ActionRollbackRequest.parse({})).toEqual({ force: false });
    expect(ActionRollbackRequest.parse({ force: true })).toEqual({ force: true });
    expect(() => ActionRollbackRequest.parse({ force: 'sim' })).toThrow();
    expect(() => ActionRollbackRequest.parse({ force: true, outra: 1 })).toThrow();
  });

  it('a resposta diz a proposta criada, a ação desfeita e se foi forçado', () => {
    expect(ActionRollbackResponse.parse({ proposalId: ID, actionId: ID, force: false })).toEqual({
      proposalId: ID,
      actionId: ID,
      force: false,
    });
    expect(() =>
      ActionRollbackResponse.parse({ proposalId: 'x', actionId: ID, force: false }),
    ).toThrow();
  });
});

describe('as ações de um produto', () => {
  const action = {
    id: ID,
    proposalId: ID,
    kind: 'publish_page',
    status: 'succeeded',
    startedAt: AT,
    finishedAt: AT,
    error: null,
    failureCode: null,
    approvalCode: 214,
    snapshot: { id: ID, takenAt: AT, hash: 'v1:abc' },
    revertsActionId: null,
    canRevert: true,
    cannotRevertReason: null,
  };

  it('aceita a ação como a API a devolve e recusa estado, tipo ou motivo desconhecidos', () => {
    expect(ProductActionView.parse(action)).toEqual(action);
    expect(ProductActions.parse({ items: [action] }).items).toHaveLength(1);
    expect(() => ProductActionView.parse({ ...action, status: 'running' })).toThrow();
    expect(() => ProductActionView.parse({ ...action, kind: 'delete_page' })).toThrow();
    expect(() =>
      ProductActionView.parse({ ...action, cannotRevertReason: 'porque sim' }),
    ).toThrow();
    expect(() => ProductActionView.parse({ ...action, extra: 1 })).toThrow();
  });

  it('os tipos e os estados são os do executor X1 (§10.2) e as recusas são as de G-65 e a do rascunho (ADR-059)', () => {
    expect(ACTION_KINDS).toEqual([
      'publish_page',
      'update_description',
      'revert_page',
      'create_draft_product',
    ]);
    expect(ACTION_STATUSES).toEqual(['started', 'succeeded', 'failed', 'rolled_back']);
    expect(REVERT_REFUSALS).toEqual([
      'not_succeeded',
      'already_reverted',
      'is_revert',
      'not_latest',
      'revert_in_progress',
      'manual_only',
    ]);
  });
});

describe('reescrever a página (G-63)', () => {
  it('é o envio sem o nome (o nome é o da loja) e com os mesmos padrões', () => {
    const parsed = ProductRewriteRequest.parse({
      sourceUrl: 'https://supplier.example/item/1',
      supplier: 'cj',
    });
    expect(parsed).toMatchObject({
      market: 'US',
      unitCostCents: null,
      shippingCostCents: null,
      notes: '',
      regulated: false,
    });
    expect(() =>
      ProductRewriteRequest.parse({
        sourceUrl: 'https://supplier.example/item/1',
        supplier: 'cj',
        title: 'Outro nome',
      }),
    ).toThrow();
    expect(() => ProductRewriteRequest.parse({ supplier: 'cj' })).toThrow();
  });

  it('a resposta traz o produto, o evento e o estágio', () => {
    expect(
      ProductRewriteResponse.parse({
        productId: ID,
        eventId: ID,
        stage: 'INTAKE',
        missingUnitCost: false,
      }).stage,
    ).toBe('INTAKE');
  });
});

describe('a página da loja num snapshot (G-71)', () => {
  it('traz a foto, o motivo dela e o HTML; `page: null` quando não há foto; o snapshot pedido é um UUID', () => {
    const page = {
      snapshotId: ID,
      reason: 'pre_write',
      takenAt: AT,
      html: '<p>Antes</p>',
      seoTitle: null,
      seoDescription: 'Uma descrição',
    };
    expect(ProductStorePage.parse({ page }).page).toEqual(page);
    expect(ProductStorePage.parse({ page: null })).toEqual({ page: null });
    expect(() => ProductStorePage.parse({ page: { ...page, reason: 'manual' } })).toThrow();
    expect(StorePageQuery.parse({})).toEqual({});
    expect(StorePageQuery.parse({ snapshot: ID })).toEqual({ snapshot: ID });
    expect(() => StorePageQuery.parse({ snapshot: 'x' })).toThrow();
  });
});

describe('os códigos de falha do executor (lista única para o executor e o Jarvis)', () => {
  it('não repete código e todos são identificadores estáveis em minúsculas', () => {
    expect(new Set(ACTION_FAILURE_CODES).size).toBe(ACTION_FAILURE_CODES.length);
    for (const code of ACTION_FAILURE_CODES) expect(code).toMatch(/^[a-z][a-z_]*$/);
  });

  it('inclui o que a tela trata de forma especial: a deriva (segunda confirmação) e a reposição que falhou', () => {
    expect(ACTION_FAILURE_CODES).toEqual(expect.arrayContaining(['drift', 'rollback_failed']));
  });

  it('o código da ação continua texto livre: um código novo do executor não quebra a lista do Jarvis', () => {
    const action = {
      id: ID,
      proposalId: ID,
      kind: 'publish_page',
      status: 'failed',
      startedAt: AT,
      finishedAt: AT,
      error: 'x',
      failureCode: 'um_codigo_de_uma_versao_mais_nova',
      approvalCode: null,
      snapshot: null,
      revertsActionId: null,
      canRevert: false,
      cannotRevertReason: null,
    };
    expect(ProductActionView.parse(action).failureCode).toBe('um_codigo_de_uma_versao_mais_nova');
  });
});
