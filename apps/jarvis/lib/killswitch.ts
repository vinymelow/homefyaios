/** Níveis do kill switch (IMPLEMENTATION.md §9.1 e §14.3). Subir é livre; descer exige a passkey. */
export const LEVEL_LABEL = {
  0: 'Normal',
  1: 'Sem escala',
  2: 'Anúncios pausados',
  3: 'Parado',
} as const;

export const LEVEL_DETAIL = {
  0: 'Tudo funcionando.',
  1: 'Nenhum aumento de orçamento nem ativação.',
  2: 'Só é possível pausar anúncios; todo o resto de anúncios está barrado.',
  3: 'Nada avança e nada é executado.',
} as const;

export type Level = keyof typeof LEVEL_LABEL;
export const LEVELS: readonly Level[] = [0, 1, 2, 3];
