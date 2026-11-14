/**
 * A política de conexões do Jarvis (G-210): a voz real precisa abrir um WebSocket na Ultravox e a sala na LiveKit; o resto continua fechado.
 */
import { describe, expect, it } from 'vitest';
import { connectSources, DEFAULT_VOICE_CONNECT_SRC } from '@/proxy';

describe('connect-src do Jarvis', () => {
  it('sem configuração: WebSocket seguro e a LiveKit por HTTPS; nenhum https genérico', () => {
    expect(connectSources(undefined)).toBe(DEFAULT_VOICE_CONNECT_SRC);
    expect(DEFAULT_VOICE_CONNECT_SRC.split(' ')).toEqual(['wss:', 'https://*.livekit.cloud']);
  });

  it('a configuração troca a lista por hosts exatos', () => {
    expect(connectSources('wss://voice.example.com https://*.livekit.cloud')).toBe(
      'wss://voice.example.com https://*.livekit.cloud',
    );
  });

  it('o que não é uma fonte bem formada fica de fora; lista vazia volta ao padrão', () => {
    expect(connectSources("wss://a.example.com; script-src 'unsafe-inline'")).toBe(
      DEFAULT_VOICE_CONNECT_SRC,
    );
    expect(connectSources("wss://ok.example.com *, http://x.example.com 'unsafe-eval'")).toBe(
      'wss://ok.example.com',
    );
  });
});
