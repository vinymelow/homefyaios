/**
 * As ações que o X2 (anúncios) cumpre (M6; ADR-047 ponto 2; IMPLEMENTATION.md §10.10). Fica numa lista própria, sem dependência do
 * conector, porque a política e os testes de quem-cumpre-o-quê precisam conhecê-la sem carregar nenhum código que escreve no mundo.
 * Criar é sempre RASCUNHO PAUSADO (INV-006); ativar nunca é automático.
 */
export const ACTION_CREATE_PAUSED = 'ads.create_paused';
export const ACTION_ACTIVATE = 'ads.activate';
export const ACTION_PAUSE = 'ads.pause';
export const ACTION_BUDGET_CHANGE = 'ads.budget_change';

export const X2_ACTIONS: readonly string[] = [
  ACTION_CREATE_PAUSED,
  ACTION_ACTIVATE,
  ACTION_PAUSE,
  ACTION_BUDGET_CHANGE,
];
