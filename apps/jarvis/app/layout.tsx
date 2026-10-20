import '@fontsource-variable/inter/wght.css';
import { GeistMono } from 'geist/font/mono';
import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Jarvis · Homefy AI OS', template: '%s · Jarvis' },
  description: 'O HUD do Homefy AI OS',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light dark',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // A CSP leva um nonce por requisição (proxy.ts), então toda página é renderizada dinamicamente.
  await connection();
  return (
    <html lang="pt-BR" className={GeistMono.variable}>
      <body>{children}</body>
    </html>
  );
}
