/**
 * A biblioteca (M5b, T-530; ADR-046 ponto 7): o que a tela diz de cada tipo de ativo, o tamanho em texto, os endereços de
 * download e a cópia do código. A biblioteca só LÊ: nada aqui grava, e o navegador nunca vê o endereço do armazenamento, só o
 * proxy da Alfred (atrás do cookie).
 */
import type { LibraryItem, LibraryType } from '@homefy/contracts';
import { ARTIFACT_STATUS_LABEL } from './product-engine';
import { CREATIVE_STATUS_LABEL } from './creatives';

/** Os itens por tipo (o contrato exporta só a união `LibraryItem`, discriminada por `kind`). */
export type LibraryPageItem = Extract<LibraryItem, { kind: 'page' }>;
export type LibraryVideoItem = Extract<LibraryItem, { kind: 'video' }>;
export type LibraryImageItem = Extract<LibraryItem, { kind: 'image' }>;

export const LIBRARY_TABS: readonly { key: LibraryType; label: string }[] = [
  { key: 'page', label: 'Páginas' },
  { key: 'image', label: 'Imagens' },
  { key: 'video', label: 'Vídeos' },
];

/** O estado vazio de cada aba: curto, e diz quando o conteúdo chega. */
export const LIBRARY_EMPTY: Record<LibraryType, { title: string; detail: string }> = {
  page: {
    title: 'Ainda não há páginas.',
    detail: 'Cada versão que o agente de página escreve aparece aqui.',
  },
  image: {
    title: 'Ainda não há imagens.',
    detail: 'Elas aparecem aqui quando o gerador cria uma imagem da página.',
  },
  video: {
    title: 'Ainda não há vídeos.',
    detail: 'Eles aparecem aqui quando um criativo é gerado.',
  },
};

/** Os estados de uma imagem da página, em português (o que a Alfred grava em `page_assets.status`). */
export const ASSET_STATUS_LABEL: Record<string, string> = {
  generated: 'Gerada, esperando você',
  approved: 'Aprovada: entra na página',
  rejected: 'Rejeitada',
};

export const ASSET_KIND_LABEL: Record<LibraryImageItem['assetKind'], string> = {
  image: 'Imagem',
  infographic: 'Infográfico',
  gif: 'GIF',
};

export const PROVENANCE_LABEL: Record<LibraryImageItem['provenance'], string> = {
  authentic: 'Do fornecedor',
  edited: 'Editada',
  ai_generated: 'Gerada por IA',
};

/** O estado vem da Alfred como texto livre: o que a tela conhece vira rótulo, o resto aparece como veio (só texto). */
export function statusLabel(kind: LibraryItem['kind'], status: string): string {
  const known: Record<string, string> =
    kind === 'page'
      ? ARTIFACT_STATUS_LABEL
      : kind === 'video'
        ? CREATIVE_STATUS_LABEL
        : ASSET_STATUS_LABEL;
  return known[status] ?? status;
}

/** Bytes em texto curto, base 1024: 0 → "0 B"; 2048 → "2 KB"; 1 572 864 → "1,5 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'] as const;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${String(rounded).replace('.', ',')} ${units[unit]}`;
}

/** O download da página: um link GET para a mesma origem (o cookie vai junto); a Alfred responde como anexo `.html`. */
export const pageDownloadUrl = (artifactId: string): string =>
  `/api/library/pages/${encodeURIComponent(artifactId)}/download`;

/** O download do vídeo: o mesmo proxy do player, com `?download=1` (anexo `.mp4`). */
export const videoDownloadUrl = (creativeId: string): string =>
  `/api/creatives/${encodeURIComponent(creativeId)}/media?download=1`;

/** A imagem pelo proxy da Alfred (a mesma origem, atrás do cookie): o navegador nunca vê o endereço do armazenamento. */
export const assetUrl = (assetId: string): string =>
  `/api/library/assets/${encodeURIComponent(assetId)}/media`;

/** O download da imagem: o mesmo proxy, com `?download=1` (anexo). */
export const assetDownloadUrl = (assetId: string): string => `${assetUrl(assetId)}?download=1`;

/** O que dizer no lugar do vídeo que não tem arquivo, em uma linha. */
export function videoWithoutFileText(status: string): string {
  switch (status) {
    case 'planned':
    case 'requested':
      return 'Sem arquivo: o pedido está na fila do provedor.';
    case 'generating':
      return 'Sem arquivo ainda: o provedor está gerando este vídeo.';
    case 'failed':
    case 'denied':
    case 'cancelled':
      return 'Sem arquivo: este vídeo não foi gerado.';
    default:
      return 'Sem arquivo para tocar nem baixar.';
  }
}

export interface ProductGroup<T extends { productId: string; productTitle: string }> {
  productId: string;
  productTitle: string;
  items: T[];
}

/** Agrupa por produto na ordem em que cada produto aparece (a lista já vem do mais novo ao mais antigo). */
export function groupByProduct<T extends { productId: string; productTitle: string }>(
  items: readonly T[],
): ProductGroup<T>[] {
  const groups = new Map<string, ProductGroup<T>>();
  for (const item of items) {
    const group = groups.get(item.productId);
    if (group) group.items.push(item);
    else {
      groups.set(item.productId, {
        productId: item.productId,
        productTitle: item.productTitle,
        items: [item],
      });
    }
  }
  return Array.from(groups.values());
}

/** Os produtos que aparecem nos itens, para o filtro (um por produto, na ordem da lista). */
export const productsOf = (
  items: readonly { productId: string; productTitle: string }[],
): { id: string; title: string }[] =>
  groupByProduct(items).map((group) => ({ id: group.productId, title: group.productTitle }));

export type CopyResult = 'copied' | 'selected';

/**
 * Copia o texto. Sem a área de transferência (página sem HTTPS, permissão negada), o fallback é seguro: seleciona o texto na tela
 * (`select`) para o dono copiar com Ctrl+C. Nunca monta marcação nem usa `execCommand`.
 */
export async function copyText(text: string, select: () => void): Promise<CopyResult> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return 'copied';
    }
  } catch {
    // cai no fallback
  }
  select();
  return 'selected';
}
