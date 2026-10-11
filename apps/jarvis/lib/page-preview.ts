/**
 * O documento do `srcdoc` da pré-visualização da página (§12.4, `PagePreview`). O HTML que chega aqui JÁ passou pelo
 * sanitizador da Alfred (lista fechada, ADR-035); o Jarvis ainda o isola num `iframe sandbox=""` (sem scripts, sem formulários,
 * sem acesso à origem) e tira dele o que a pré-visualização não deve fazer:
 *
 *  - imagens viram um quadro com o texto alternativo: o Jarvis não carrega conteúdo de terceiros (CSP `img-src 'self'`);
 *  - links perdem o `href`: clicar não leva a lugar nenhum de dentro da pré-visualização.
 *
 * O estilo vem de uma folha estática da mesma origem (`/page-preview.css`): o `srcdoc` herda a CSP da página, que não aceita
 * `<style>` embutido sem nonce.
 */
export const PREVIEW_WIDTHS = [375, 768, 1280] as const;
export type PreviewWidth = (typeof PREVIEW_WIDTHS)[number];

const NO_ALT = '(imagem sem texto alternativo)';

export function previewDocument(html: string): string {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');

  for (const img of Array.from(parsed.body.querySelectorAll('img'))) {
    const placeholder = parsed.createElement('div');
    placeholder.className = 'img-ph';
    placeholder.setAttribute('role', 'img');
    const alt = img.getAttribute('alt')?.trim();
    placeholder.setAttribute('aria-label', alt || NO_ALT);
    placeholder.textContent = alt || NO_ALT;
    img.replaceWith(placeholder);
  }
  for (const link of Array.from(parsed.body.querySelectorAll('a[href]'))) {
    link.removeAttribute('href');
    link.removeAttribute('target');
  }

  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<link rel="stylesheet" href="/page-preview.css"></head>',
    `<body><main class="page">${parsed.body.innerHTML}</main></body></html>`,
  ].join('');
}
