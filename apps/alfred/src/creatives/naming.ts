/**
 * O nome de cada vídeo: `{produto}_{conceito}_{gancho}_v{n}` (padrão do A6 em `naming`, Especificação §5.5). É o nome que o dono vê na
 * matriz e que o anúncio leva ao Meta no M6, então só tem letras minúsculas, números e hífen dentro de cada parte, e o produto leva o
 * final do id para dois produtos de título parecido nunca darem o mesmo nome. A checagem `CK-NAME` (T-509) confere este padrão.
 */

/** `fridge-storage-rack-3fa9c1d2_c1_h2_v1`. */
export const CREATIVE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*_c[1-9]\d?_h[1-9]_v[1-9]\d*$/;

const MAX_SLUG = 24;

/** O título como parte de um nome: sem acento, minúsculo, hífen entre as palavras, no máximo 24 letras. */
export function productSlug(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
  return slug === '' ? 'produto' : slug;
}

export interface CreativeNameParts {
  productTitle: string;
  productId: string;
  conceptId: string;
  hookId: string;
  /** O `v{n}`: a tomada do mesmo roteiro (um provedor a mais no bake-off é outra tomada). */
  variant: number;
}

export function creativeName(parts: CreativeNameParts): string {
  const tail = parts.productId.replaceAll('-', '').toLowerCase().slice(-8);
  const name = `${productSlug(parts.productTitle)}-${tail}_${parts.conceptId}_${parts.hookId}_v${parts.variant}`;
  if (!CREATIVE_NAME.test(name)) {
    throw new RangeError(`o nome "${name}" não segue o padrão {produto}_{conceito}_{gancho}_v{n}`);
  }
  return name;
}
