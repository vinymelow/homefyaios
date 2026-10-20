/**
 * Os textos do Pipeline (§13.2) para o dono, em português do Brasil. A regra de qual estágio cai em qual coluna é do
 * contrato (`MACRO_STAGE_OF` em `@homefy/contracts`); aqui só estão os rótulos.
 */
import type { MacroStage, ProductFilter, ProductStage } from '@homefy/contracts';

export const MACRO_LABEL: Record<MacroStage, string> = {
  ENTRY: 'Entrada',
  CREATION: 'Criação',
  BLOCKED: 'Bloqueado',
  READY: 'Pronto para publicar',
  PUBLISHED: 'Publicado',
  CREATIVES: 'Criativos',
  TESTING: 'Em teste',
  SCALING: 'Escala',
  CLOSED: 'Encerrado',
};

export const STAGE_LABEL: Record<ProductStage, string> = {
  SUBMITTED: 'Enviado',
  INTAKE: 'Triagem',
  INTELLIGENCE: 'Inteligência',
  RESEARCH: 'Pesquisa',
  NEEDS_DATA: 'Falta dado',
  STRATEGY: 'Estratégia',
  COPY: 'Texto',
  PAGE_BUILD: 'Montagem da página',
  AUDIT: 'Auditoria',
  REWORK: 'Retrabalho',
  BLOCKED: 'Bloqueado',
  STAGED: 'Pronto para publicar',
  PUBLISHED: 'Publicado',
  CREATIVE_BRIEF: 'Briefing de criativos',
  CREATIVES: 'Criativos',
  CREATIVE_REVIEW: 'Revisão de criativos',
  AD_TEST_READY: 'Pronto para teste',
  TESTING: 'Em teste',
  LEARN: 'Aprendizado',
  SCALING: 'Escala',
  FATIGUE: 'Fadiga',
  PAUSED_STOCK: 'Pausado por estoque',
  KILLED: 'Encerrado',
  ARCHIVED: 'Arquivado',
};

export const SHOPIFY_STATUS_LABEL = {
  ACTIVE: 'Ativo',
  DRAFT: 'Rascunho',
  ARCHIVED: 'Arquivado',
} as const;

/** O nome curto de cada pendência (os botões de filtro e os selos do cartão). */
export const FILTER_LABEL: Record<ProductFilter, string> = {
  no_html: 'Sem HTML',
  no_text: 'Sem texto',
  draft: 'Rascunho',
  no_cost: 'Sem custo',
  no_supplier: 'Sem fornecedor',
  removed: 'Removidos',
};

/** O selo de uma pendência num cartão ou numa lista (singular, ao contrário do botão de filtro). */
export const FLAG_LABEL: Record<ProductFilter, string> = {
  no_html: 'Sem HTML',
  no_text: 'Sem texto',
  draft: 'Rascunho',
  no_cost: 'Sem custo',
  no_supplier: 'Sem fornecedor',
  removed: 'Removido da Shopify',
};

/** O que cada pendência quer dizer, para a tela de detalhe. */
export const FLAG_EXPLANATION: Record<ProductFilter, string> = {
  no_html:
    'A página do produto na Shopify não tem HTML (descrição vazia): entra na fila de criação.',
  no_text: 'A descrição não tem texto (vazia ou só com imagem).',
  draft: 'O produto está em rascunho na Shopify: ainda não está à venda.',
  no_cost: 'Sem custo unitário: sem ele o produto não entra em teste de anúncios.',
  no_supplier: 'Sem fornecedor cadastrado.',
  removed: 'Não existe mais na Shopify. A linha é mantida; se voltar à loja, volta sozinha.',
};

/** Os selos que aparecem no cartão do quadro (custo e fornecedor valem para todos no começo: seriam só ruído). */
export const CARD_FLAGS: readonly ProductFilter[] = ['no_html', 'no_text', 'draft', 'removed'];
