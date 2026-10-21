/**
 * Nomes de arquivo para download (biblioteca, M5b): só ASCII seguro, sem barra, aspas, ponto no começo nem caracteres de controle.
 * O nome nunca vem direto de dado de fora (INV-004): o título do produto passa por aqui antes de ir ao `Content-Disposition`.
 */
export function slugify(text: string, fallback = 'produto', max = 40): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return slug === '' ? fallback : slug;
}

/** O cabeçalho `Content-Disposition: attachment` com o nome já seguro (ASCII; sem `filename*`). */
export const attachment = (filename: string): string => `attachment; filename="${filename}"`;
