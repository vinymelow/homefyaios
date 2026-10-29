/**
 * Os nomes das revisões de agente na tela (M11; ADR-049): a pergunta do cartão por tipo ("Aprender isto?" numa lição, "Aplicar esta mudança?" numa
 * edição pedida na tela Agentes…), o tipo e o estado. Um módulo só de texto: o cartão da decisão e a tela Agentes leem daqui.
 */
/** A pergunta do cartão de uma revisão, pelo tipo. */
export const REVISION_QUESTION = {
  lesson: 'Aprender isto?',
  edit: 'Aplicar esta mudança?',
  create: 'Criar este agente?',
  disable: 'Desativar este agente?',
  enable: 'Reativar este agente?',
} as const;

export const REVISION_KIND_LABEL = {
  lesson: 'Lição',
  edit: 'Mudança',
  create: 'Criação',
  disable: 'Desativação',
  enable: 'Reativação',
} as const;

export const REVISION_STATUS_LABEL = {
  proposed: 'Esperando você',
  applied: 'Aplicada',
  rejected: 'Recusada',
  undone: 'Desfeita',
} as const;
