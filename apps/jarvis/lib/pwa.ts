/**
 * O Jarvis instalável (ADR-065). Os valores do manifesto e das metatags moram aqui para o teste conferir que os dois dizem o mesmo
 * e que os arquivos citados existem. As cores são as do tema (`packages/ui-tokens/tokens.css`): `--bg` claro e escuro.
 */
export const PWA = {
  name: 'Jarvis · Homefy AI OS',
  shortName: 'Jarvis',
  description: 'O HUD do Homefy AI OS: a operação da loja e as decisões, no celular.',
  startUrl: '/',
  scope: '/',
  /** Fundo da tela de abertura e cor da barra: o escuro, o mesmo fundo do ícone. */
  backgroundColor: '#15130F',
  themeColorDark: '#15130F',
  themeColorLight: '#E8E3DA',
  icons: {
    small: { src: '/icons/icon-192.png', sizes: '192x192' },
    large: { src: '/icons/icon-512.png', sizes: '512x512' },
    apple: '/icons/apple-touch-icon.png',
  },
  /** Arquivos que o service worker guarda para a tela sem conexão (e só eles). */
  offlinePage: '/offline.html',
} as const;
