/**
 * Manifesto do app instalado (ADR-065). Fica fora dos grupos de rota de propósito: o navegador o busca sem cookie, e ele nunca pode
 * redirecionar para o login (um manifesto que redireciona derruba o critério de instalação).
 */
import type { MetadataRoute } from 'next';
import { PWA } from '@/lib/pwa';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: PWA.name,
    short_name: PWA.shortName,
    description: PWA.description,
    lang: 'pt-BR',
    start_url: PWA.startUrl,
    scope: PWA.scope,
    // Tela cheia, sem a barra do navegador. Os links externos continuam abrindo no navegador.
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: PWA.backgroundColor,
    theme_color: PWA.themeColorDark,
    categories: ['business', 'productivity'],
    icons: [
      { ...PWA.icons.small, type: 'image/png', purpose: 'any' },
      { ...PWA.icons.large, type: 'image/png', purpose: 'any' },
      // O desenho cabe na zona segura de 80%, então o mesmo arquivo serve ao ícone redondo do Android.
      { ...PWA.icons.large, type: 'image/png', purpose: 'maskable' },
    ],
  };
}
