/**
 * As abas do detalhe do produto (§13.2). Vive fora do componente (que é de cliente) porque a página, que é de servidor, também
 * lê a aba pedida na URL (`?aba=`): uma função exportada de um módulo de cliente não roda no servidor.
 */
export const PRODUCT_TABS = [
  { key: 'geral', label: 'Visão geral' },
  { key: 'pagina', label: 'Página' },
  { key: 'fatos', label: 'Fatos' },
  { key: 'artefatos', label: 'Artefatos' },
  { key: 'publicacoes', label: 'Publicações' },
  { key: 'criativos', label: 'Criativos' },
  { key: 'execucoes', label: 'Execuções' },
] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number]['key'];

/** A aba pedida na URL; qualquer valor desconhecido (ou ausente) cai na Visão geral. */
export const parseTab = (raw: string | undefined): ProductTab =>
  PRODUCT_TABS.find((tab) => tab.key === raw)?.key ?? 'geral';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A versão do HTML pedida na URL (`?versao=`): só um UUID; qualquer outra coisa é ignorada. */
export const parseVersion = (raw: string | undefined): string | null =>
  raw !== undefined && UUID.test(raw) ? raw : null;
