/**
 * CSP com nonce por requisição e cabeçalhos de segurança (Next 16 chama este arquivo de "proxy"; era o middleware).
 * As páginas são renderizadas dinamicamente (o nonce só existe com uma requisição). Sem `unsafe-inline` para script;
 * estilos inline de atributo (`style=""`) são permitidos só no escopo de atributo, porque o React os gera.
 */
import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const isProduction = process.env.NODE_ENV === 'production';
  const csp = [
    "default-src 'self'",
    // 'wasm-unsafe-eval': o detector local da palavra de ativação (onnxruntime-web em WASM, servido pela própria app; ADR-054 ponto 3).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isProduction ? '' : " 'unsafe-eval'"}`,
    // O onnxruntime-web roda o WASM num Worker dele, carregado da própria origem (às vezes por blob:).
    "worker-src 'self' blob:",
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isProduction ? ['upgrade-insecure-requests'] : []),
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  response.headers.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
  return response;
}

export const config = {
  matcher: [
    {
      // Páginas e rotas do app; a API, os estáticos e as pré-buscas ficam de fora.
      source: '/((?!api|auth|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
