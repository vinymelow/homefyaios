import '@fontsource-variable/inter/wght.css';
import { GeistMono } from 'geist/font/mono';
import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { PwaRegister } from '@/components/PwaRegister';
import { PWA } from '@/lib/pwa';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Jarvis · Homefy AI OS', template: '%s · Jarvis' },
  description: 'O HUD do Homefy AI OS',
  robots: { index: false, follow: false },
  // O app instalado (ADR-065): o manifesto vem de app/manifest.ts; o iPhone lê o ícone e o modo "app" daqui.
  applicationName: PWA.shortName,
  icons: { icon: PWA.icons.small.src, apple: PWA.icons.apple },
  // Barra de status do sistema em modo padrão (opaca): o conteúdo começa abaixo dela, sem mexer no layout.
  appleWebApp: { capable: true, title: PWA.shortName, statusBarStyle: 'default' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light dark',
  // Deixa o `env(safe-area-inset-*)` valer no iPhone (a barra de baixo já o usa).
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: PWA.themeColorLight },
    { media: '(prefers-color-scheme: dark)', color: PWA.themeColorDark },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // A CSP leva um nonce por requisição (proxy.ts), então toda página é renderizada dinamicamente.
  await connection();
  return (
    <html lang="pt-BR" className={GeistMono.variable}>
      <body>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
