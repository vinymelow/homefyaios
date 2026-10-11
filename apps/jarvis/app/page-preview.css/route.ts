/**
 * A folha de estilo da pré-visualização da página (`lib/page-preview.ts`). Vive numa rota (e não em `public/`) para seguir
 * junto com o servidor `standalone` sem mudar a imagem. É só CSS neutro, sem dado nenhum: pode ser público.
 *
 * É uma pré-visualização ESTRUTURAL: o tema real da loja (WAREHOUSE) muda tipografia e espaçamento. O que ela garante é
 * que a ordem, os títulos, as listas e os textos são os que o cliente vai ler.
 */
const CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: #fff; color: #111; font: 16px/1.55 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.page { padding: 16px; max-width: 760px; margin: 0 auto; overflow-wrap: anywhere; }
h1, h2, h3, h4 { line-height: 1.25; margin: 1.4em 0 0.5em; }
h1 { font-size: 1.6rem; } h2 { font-size: 1.3rem; } h3 { font-size: 1.1rem; }
p, ul, ol, dl, table, details, blockquote { margin: 0.75em 0; }
ul, ol { padding-left: 1.4em; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
details { border: 1px solid #ddd; border-radius: 6px; padding: 8px 12px; }
summary { cursor: default; font-weight: 600; }
blockquote { border-left: 3px solid #ccc; padding-left: 12px; color: #444; }
a { color: #0a58ca; text-decoration: underline; }
.img-ph { display: flex; align-items: center; justify-content: center; min-height: 140px; margin: 0.75em 0; padding: 12px; border: 1px dashed #999; border-radius: 6px; background: #f2f2f2; color: #555; font-size: 0.9rem; text-align: center; }
`;

export function GET(): Response {
  return new Response(CSS.trim(), {
    headers: {
      'content-type': 'text/css; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
}
