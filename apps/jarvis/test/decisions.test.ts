import { APPROVAL_ONLY_ACTIONS } from '@homefy/contracts/proposals';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../lib/api';
import {
  actionLabel,
  AD_FORMAT_LABEL,
  cardOffersAdjust,
  competitorLink,
  daysRunningText,
  decisionErrorMessage,
  SELECTION_ERROR_TEXT,
  describeCondition,
  factLabel,
  formatBytes,
  formatFactValue,
  isApprovalOnly,
  isOpen,
  PROPOSAL_STATUS_LABEL,
  proposalStatusLabel,
} from '../lib/decisions';

describe('textos das decisões (§13.3)', () => {
  it('a ação aparece por extenso; ação desconhecida aparece pelo nome técnico, nunca escondida', () => {
    expect(actionLabel('shopify.publish_page')).toBe('Publicar a página do produto');
    // ADR-059: o cartão do rascunho diz ao dono que clientes não veem; leva a página, então aprova ou ajusta (ADR-055 §2).
    expect(actionLabel('shopify.create_draft_product')).toBe(
      'Criar o rascunho do produto na loja (não fica visível para clientes)',
    );
    expect(cardOffersAdjust('shopify.create_draft_product')).toBe(true);
    expect(isApprovalOnly('shopify.create_draft_product')).toBe(false);
    expect(actionLabel('video.generate')).toBe('Gerar um vídeo de criativo');
    expect(actionLabel('creatives.approve_round')).toBe('Aprovar a rodada de criativos');
    expect(actionLabel('research.approve_competitors')).toBe('Escolher os concorrentes a seguir');
    expect(actionLabel('ads.activate')).toBe('ads.activate');
  });

  it('a escolha de concorrentes é só de aprovação, e aprovada diz "os concorrentes estão liberados"', () => {
    expect(isApprovalOnly('research.approve_competitors')).toBe(true);
    const card = { actionType: 'research.approve_competitors' } as const;
    expect(proposalStatusLabel({ ...card, status: 'approved' })).toBe(
      'Aprovada: os concorrentes estão liberados',
    );
    expect(proposalStatusLabel({ ...card, status: 'rejected' })).toBe(
      PROPOSAL_STATUS_LABEL.rejected,
    );
  });

  it('o endereço do concorrente só vira link se for http(s) sem usuário e senha', () => {
    expect(competitorLink('https://www.loja.example/p?x=1')).toEqual({
      href: 'https://www.loja.example/p?x=1',
      host: 'www.loja.example',
    });
    expect(competitorLink(' http://loja.example ')?.host).toBe('loja.example');
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<b>x</b>',
      'ftp://loja.example',
      'https://u:p@loja.example',
      '//loja.example',
      'loja.example',
      '',
    ])
      expect(competitorLink(url)).toBeNull();
  });

  it('formato e tempo de anúncio em português', () => {
    expect(AD_FORMAT_LABEL).toEqual({ image: 'imagem', video: 'vídeo', unknown: 'não sei' });
    expect(daysRunningText(1)).toBe('anuncia há 1 dia');
    expect(daysRunningText(47)).toBe('anuncia há 47 dias');
  });

  it('os dois erros da escolha viram a frase curta; os outros seguem a mensagem da Alfred', () => {
    for (const code of ['approval.selection_invalid', 'approval.selection_not_allowed'])
      expect(decisionErrorMessage(new ApiError(400, code, 'interno'))).toBe(
        'A escolha não bate com a lista do cartão. Atualize a página.',
      );
    expect(SELECTION_ERROR_TEXT).toContain('Atualize a página');
    expect(
      decisionErrorMessage(new ApiError(409, 'approval.already_decided', 'Já decidido.')),
    ).toBe('Já decidido.');
    expect(decisionErrorMessage(new Error('x'))).toBe('Algo deu errado.');
  });

  it('todo estado da proposta tem texto', () => {
    for (const status of Object.keys(PROPOSAL_STATUS_LABEL))
      expect(PROPOSAL_STATUS_LABEL[status as keyof typeof PROPOSAL_STATUS_LABEL]).not.toBe('');
  });

  it('a ação cujo efeito é a própria aprovação é a do contrato de propostas (ADR-043), e o estado dela não "espera a execução"', () => {
    // o Jarvis não carrega o contrato de propostas: este teste garante que a lista local não diverge dele
    expect(APPROVAL_ONLY_ACTIONS.every((action) => isApprovalOnly(action))).toBe(true);
    expect(isApprovalOnly('video.generate')).toBe(false);
    expect(isApprovalOnly('shopify.publish_page')).toBe(false);

    const round = { actionType: 'creatives.approve_round' } as const;
    expect(proposalStatusLabel({ ...round, status: 'approved' })).toBe(
      'Aprovada: a rodada está liberada',
    );
    // os outros estados e as outras ações seguem a tabela de sempre
    expect(proposalStatusLabel({ ...round, status: 'expired' })).toBe(
      PROPOSAL_STATUS_LABEL.expired,
    );
    expect(proposalStatusLabel({ actionType: 'video.generate', status: 'approved' })).toBe(
      PROPOSAL_STATUS_LABEL.approved,
    );
  });

  it('só o cartão em "awaiting_approval" está aberto', () => {
    expect(isOpen({ status: 'awaiting_approval' })).toBe(true);
    for (const status of ['approved', 'denied', 'rejected', 'expired', 'executed'] as const)
      expect(isOpen({ status })).toBe(false);
  });

  it('o fato tem nome para gente; fato desconhecido mostra a chave', () => {
    expect(factLabel('product.page_matches_shopify')).toBe('Preço e variantes batem com a Shopify');
    expect(factLabel('outro.fato')).toBe('outro.fato');
  });

  it('os fatos do vídeo (M5) têm nome para gente', () => {
    for (const key of [
      'creative.audit_passed',
      'creative.ai_disclosure_ok',
      'creative.provider_ok',
      'account.ai_spend_after_cents',
      'product.ai_cost_after_micros',
    ])
      expect(factLabel(key), key).not.toBe(key);
  });
});

describe('formatFactValue', () => {
  it.each([
    ['product.regulated', true, 'sim'],
    ['product.regulated', false, 'não'],
    ['product.page_matches_shopify', null, 'sem dado'],
    ['proposal.money_at_risk_cents', 12_345, 'US$ 123,45'],
    ['account.ai_spend_after_cents', 252, 'US$ 2,52'],
    ['product.ai_cost_after_micros', 2_760_000, 'US$ 2,7600'],
    ['creative.provider_ok', false, 'não'],
    ['audit.html_bytes', 61_440, '60,0 KB'],
    ['audit.html_bytes', 900, '900 B'],
    ['audit.issue_count', 3, '3'],
    ['audit.verdict', 'PASS', 'aprovado (PASS)'],
    ['audit.verdict', 'NONE', 'nenhum'],
    ['proposal.risk', 'low', 'low'],
  ] as const)('%s = %s vira "%s"', (key, value, text) => {
    expect(formatFactValue(key, value)).toBe(text);
  });

  it('formatBytes usa vírgula e uma casa, só com inteiros', () => {
    expect(formatBytes(12_595)).toBe('12,3 KB');
    expect(formatBytes(1024)).toBe('1,0 KB');
  });
});

describe('describeCondition (o que a regra pedia e o que a política viu)', () => {
  it('dado ausente é dito como "sem dado" (a falta de dado não vale, INV-011)', () => {
    expect(
      describeCondition({
        fact: 'product.page_matches_shopify',
        op: 'eq',
        expected: true,
        observed: null,
      }),
    ).toEqual({
      label: 'Preço e variantes batem com a Shopify',
      expected: 'tem de ser sim',
      observed: 'sem dado',
    });
  });

  it('limite numérico: "no máximo", com o tamanho legível', () => {
    expect(
      describeCondition({
        fact: 'audit.html_bytes',
        op: 'lte',
        expected: 61_440,
        observed: 70_000,
      }),
    ).toMatchObject({ expected: 'tem de ser no máximo 60,0 KB', observed: '68,4 KB' });
  });

  it('lista de valores aceitos', () => {
    expect(
      describeCondition({
        fact: 'product.stage',
        op: 'in',
        expected: ['STAGED', 'PUBLISHED'],
        observed: 'AUDIT',
      }),
    ).toMatchObject({ expected: 'tem de ser um destes: STAGED, PUBLISHED', observed: 'AUDIT' });
  });

  it.each([
    ['neq', 'não pode ser'],
    ['lt', 'tem de ser menor que'],
    ['gt', 'tem de ser maior que'],
    ['gte', 'tem de ser no mínimo'],
  ] as const)('operador %s', (op, text) => {
    expect(
      describeCondition({ fact: 'audit.issue_count', op, expected: 1, observed: 0 }).expected,
    ).toBe(`${text} 1`);
  });
});
