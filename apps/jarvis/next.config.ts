/**
 * Configuração do Next.js do Jarvis (ADR-012).
 *
 *  - O Jarvis é só interface: a API vive na mesma origem (o Caddy interno manda `/api/*` e `/auth/*` para o
 *    alfred-api). Em desenvolvimento e nos testes de ponta a ponta não há Caddy, então os mesmos caminhos são
 *    repassados à Alfred por `rewrites`, o que mantém cookie simples, sem CORS e sem token no navegador.
 *  - `ALFRED_INTERNAL_URL` é variável de SERVIDOR: nunca vai ao navegador (INV-008). O navegador só recebe variáveis
 *    `NEXT_PUBLIC_*` de uma lista fechada (lib/public-env.ts, conferida por teste).
 *  - `compress: false`: o SSE precisa passar sem buffer; quem comprime é o Caddy.
 */
import { join } from 'node:path';
import type { NextConfig } from 'next';

const alfred = process.env.ALFRED_INTERNAL_URL ?? 'http://127.0.0.1:3001';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  compress: false,
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '..', '..'),
  transpilePackages: ['@homefy/contracts', '@homefy/core', '@homefy/ui-tokens'],
  // O Jarvis não usa `next/image`. Sem otimizador, se um dia alguém usar, a imagem sai como está em vez de quebrar:
  // o `sharp` (libvips) nem existe na imagem de produção (apps/jarvis/Dockerfile).
  images: { unoptimized: true },
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${alfred}/api/:path*` },
      { source: '/auth/:path*', destination: `${alfred}/auth/:path*` },
    ];
  },
};

export default config;
