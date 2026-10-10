import { IMAGE_HOST } from './allowlist';

/** Controles que nunca pertencem a uma URL nem a um texto de venda: NUL, C0 (menos tab/linha), DEL e C1. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

function parseHttps(raw: string): URL | null {
  const value = raw.trim();
  if (value === '' || value.length > 2048 || CONTROL.test(value) || /[\s\\]/.test(value))
    return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hostname === ''
  ) {
    return null;
  }
  return url;
}

/** `src` de imagem: HTTPS, no CDN da Shopify, sem porta nem credenciais. Devolve a URL normalizada, ou `null`. */
export function safeImageSrc(raw: string): string | null {
  const url = parseHttps(raw);
  if (!url || url.hostname !== IMAGE_HOST || url.port !== '') return null;
  return url.href;
}

/** `href` de link: só HTTPS (nada de `javascript:`, `data:`, `mailto:`, relativo). Devolve a URL normalizada, ou `null`. */
export function safeHref(raw: string): string | null {
  const url = parseHttps(raw);
  return url ? url.href : null;
}
