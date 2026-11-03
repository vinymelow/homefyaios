/**
 * As páginas mínimas do portão (M13; ADR-056 ponto 3): a tela "Entrar com Google" e as respostas de recusa. HTML puro, SEM script e sem nada de fora
 * (nenhum arquivo do Jarvis é carregado antes do portão): estilo no próprio arquivo, liberado só por esta CSP. Todo texto é fixo e em português; nada
 * do que o Google respondeu é repetido (INV-004), então não há o que escapar.
 */

export const GATE_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const STYLE = `
:root{color-scheme:light dark;--bg:#fff;--fg:#14161a;--dim:#5b6470;--accent:#0b57d0;--on:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0e1013;--fg:#eef1f5;--dim:#9aa4b2;--accent:#8ab4f8;--on:#0e1013}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:grid;min-height:100dvh;place-items:center;padding:16px}
main{max-width:26rem;width:100%}
h1{font-size:1.5rem;margin:0 0 .25rem;letter-spacing:-.02em}
p{margin:.5rem 0;color:var(--dim)}
a.btn{display:inline-flex;min-height:44px;align-items:center;padding:0 20px;margin-top:12px;border-radius:10px;background:var(--accent);color:var(--on);font-weight:600;text-decoration:none}
a.btn:focus-visible{outline:3px solid currentColor;outline-offset:2px}
`;

function page(
  title: string,
  heading: string,
  lines: readonly string[],
  link?: { href: string; text: string },
): string {
  const paragraphs = lines.map((line) => `<p>${line}</p>`).join('');
  const button = link ? `<a class="btn" href="${link.href}">${link.text}</a>` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${STYLE}</style></head><body><main><h1>${heading}</h1>${paragraphs}${button}</main></body></html>`;
}

/** A tela de entrada: um botão e a frase das duas camadas. */
export const signInPage = (): string =>
  page(
    'Entrar — Jarvis',
    'Jarvis',
    ['Entre com a conta Google autorizada.', 'Depois, a passkey.'],
    { href: '/auth/google/start', text: 'Entrar com Google' },
  );

/** Falta a credencial do Google em Conexões: nada entra. */
export const noCredentialsPage = (): string =>
  page('Indisponível — Jarvis', 'Jarvis indisponível', [
    'Configure o login Google em Conexões, pela Tailscale.',
  ]);

/** Nenhum e-mail permitido: nada entra. */
export const noAllowlistPage = (): string =>
  page('Indisponível — Jarvis', 'Jarvis indisponível', [
    'Defina o e-mail permitido em Ajustes, pela Tailscale.',
  ]);

/** O e-mail do Google não está na lista (ou não foi verificado). */
export const notAllowedPage = (): string =>
  page(
    'Acesso negado — Jarvis',
    'Este e-mail não pode entrar',
    ['Use a conta Google autorizada.'],
    { href: '/auth/google/entrar', text: 'Tentar de novo' },
  );

/** Qualquer outra falha do fluxo: não diz o motivo. */
export const failedPage = (): string =>
  page(
    'Não deu para entrar — Jarvis',
    'Não deu para entrar',
    ['Tente de novo. Se repetir, confira o login Google em Conexões, pela Tailscale.'],
    { href: '/auth/google/entrar', text: 'Tentar de novo' },
  );
