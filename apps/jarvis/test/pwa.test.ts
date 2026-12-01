/**
 * O Jarvis instalável (ADR-065): o manifesto, os ícones, a tela sem conexão e, sobretudo, o que o service worker NÃO faz
 * (guardar dado, tocar em /api ou /auth, reenviar algo). O worker é executado de verdade, num contexto isolado com fakes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import manifest from '@/app/manifest';
import { PWA } from '@/lib/pwa';

const publicDir = join(import.meta.dirname, '..', 'public');
const read = (file: string): string => readFileSync(join(publicDir, file), 'utf8');

/** Largura e altura de um PNG, lidas do cabeçalho IHDR. */
function pngSize(file: string): { width: number; height: number; colorType: number } {
  const buf = readFileSync(join(publicDir, file));
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] ?? -1 };
}

describe('manifesto', () => {
  const m = manifest();

  it('abre em tela cheia, a partir da raiz, com nome curto e cores do tema', () => {
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('/');
    expect(m.scope).toBe('/');
    expect(m.short_name).toBe('Jarvis');
    expect(m.short_name!.length).toBeLessThanOrEqual(12);
    expect(m.background_color).toBe(PWA.backgroundColor);
    expect(m.theme_color).toBe(PWA.themeColorDark);
    expect(m.lang).toBe('pt-BR');
  });

  it('tem ícones de 192 e 512 px e um maskable, e cada arquivo existe com o tamanho dito', () => {
    const icons = m.icons ?? [];
    expect(icons.some((i) => i.sizes === '192x192' && i.purpose === 'any')).toBe(true);
    expect(icons.some((i) => i.sizes === '512x512' && i.purpose === 'any')).toBe(true);
    expect(icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
    for (const icon of icons) {
      const [w] = String(icon.sizes).split('x').map(Number);
      const size = pngSize(String(icon.src).replace(/^\//, ''));
      expect(size.width).toBe(w);
      expect(size.height).toBe(w);
    }
  });

  it('o ícone da tela de início do iPhone é um quadrado opaco de 180 px (sem canal alfa)', () => {
    const size = pngSize(PWA.icons.apple.replace(/^\//, ''));
    expect(size.width).toBe(180);
    expect(size.height).toBe(180);
    // Cor 2 = RGB; 6 = RGBA (o iOS pinta o transparente de preto).
    expect(size.colorType).toBe(2);
  });
});

describe('tela sem conexão', () => {
  const html = read('offline.html');

  it('não tem script nem estilo dentro da página (a CSP do Jarvis não permite) e usa o CSS à parte', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle=/i);
    expect(html).toContain('href="/offline.css"');
    expect(read('offline.css').length).toBeGreaterThan(100);
  });

  it('diz o essencial em poucas linhas e deixa claro que nada foi aprovado', () => {
    expect(html).toContain('Sem conexão');
    expect(html).toContain('Nada foi aprovado nem enviado.');
    expect(html).toContain('href="/"');
  });
});

type Handler = (event: Record<string, unknown>) => void;

/** Roda o sw.js com fakes e devolve os ouvintes que ele registrou e o que ele pediu ao cache. */
function loadWorker(opts: { network: 'ok' | 'down'; cached?: string[] }): {
  handlers: Record<string, Handler>;
  cacheOps: { opened: string[]; addAll: string[][]; deleted: string[] };
  fetchCalls: string[];
  claimed: () => boolean;
} {
  const handlers: Record<string, Handler> = {};
  const cacheOps = { opened: [] as string[], addAll: [] as string[][], deleted: [] as string[] };
  const fetchCalls: string[] = [];
  let claimed = false;
  const store = new Map<string, Response>([
    ['/offline.html', new Response('OFFLINE', { status: 200 })],
  ]);
  const fakeCaches = {
    open: (name: string) => {
      cacheOps.opened.push(name);
      return Promise.resolve({
        addAll: (urls: string[]) => {
          cacheOps.addAll.push(urls);
          return Promise.resolve();
        },
      });
    },
    keys: () => Promise.resolve(opts.cached ?? ['jarvis-offline-v1', 'outro-cache']),
    delete: (name: string) => {
      cacheOps.deleted.push(name);
      return Promise.resolve(true);
    },
    match: (url: string) => Promise.resolve(store.get(url)),
  };
  const self = {
    addEventListener: (type: string, handler: Handler) => {
      handlers[type] = handler;
    },
    skipWaiting: () => Promise.resolve(),
    clients: {
      claim: () => {
        claimed = true;
        return Promise.resolve();
      },
    },
  };
  const context = vm.createContext({
    self,
    caches: fakeCaches,
    URL,
    Response,
    fetch: (request: { url: string }) => {
      fetchCalls.push(request.url);
      return opts.network === 'ok'
        ? Promise.resolve(new Response('PAGE'))
        : Promise.reject(new TypeError('Failed to fetch'));
    },
  });
  vm.runInContext(read('sw.js'), context);
  return { handlers, cacheOps, fetchCalls, claimed: () => claimed };
}

function fetchEvent(
  url: string,
  mode: string,
  method = 'GET',
): { respondWith: ReturnType<typeof vi.fn>; request: unknown } {
  return { respondWith: vi.fn(), request: { url, mode, method } };
}

describe('service worker', () => {
  it('na instalação guarda só a tela sem conexão, o CSS dela e o ícone', async () => {
    const w = loadWorker({ network: 'ok' });
    let waited: Promise<unknown> = Promise.resolve();
    w.handlers.install!({ waitUntil: (p: Promise<unknown>) => (waited = p) });
    await waited;
    expect(w.cacheOps.opened).toEqual(['jarvis-offline-v1']);
    expect(w.cacheOps.addAll).toEqual([['/offline.html', '/offline.css', '/icons/icon-192.png']]);
  });

  it('na ativação apaga caches antigos e assume as abas abertas', async () => {
    const w = loadWorker({ network: 'ok' });
    let waited: Promise<unknown> = Promise.resolve();
    w.handlers.activate!({ waitUntil: (p: Promise<unknown>) => (waited = p) });
    await waited;
    expect(w.cacheOps.deleted).toEqual(['outro-cache']);
    expect(w.claimed()).toBe(true);
  });

  it('abrir uma página sem rede mostra a tela sem conexão', async () => {
    const w = loadWorker({ network: 'down' });
    const event = fetchEvent('https://jarvis.example/decisions', 'navigate');
    w.handlers.fetch!(event);
    expect(event.respondWith).toHaveBeenCalledOnce();
    const response = (await event.respondWith.mock.calls[0]![0]) as Response;
    expect(await response.text()).toBe('OFFLINE');
  });

  it('com rede, entrega a página da rede como está (não guarda nada)', async () => {
    const w = loadWorker({ network: 'ok' });
    const event = fetchEvent('https://jarvis.example/', 'navigate');
    w.handlers.fetch!(event);
    const response = (await event.respondWith.mock.calls[0]![0]) as Response;
    expect(await response.text()).toBe('PAGE');
    expect(w.cacheOps.addAll).toEqual([]);
  });

  it('não toca em /api nem /auth (decisões, SSE e login passam direto), nem em POST, nem no que não é navegação', () => {
    const w = loadWorker({ network: 'down' });
    const cases: Array<[string, string, string]> = [
      ['https://jarvis.example/api/events', 'navigate', 'GET'],
      ['https://jarvis.example/api/decisions/1/approve', 'navigate', 'POST'],
      ['https://jarvis.example/auth/login', 'navigate', 'GET'],
      ['https://jarvis.example/decisions', 'navigate', 'POST'],
      ['https://jarvis.example/api/stream', 'cors', 'GET'],
      ['https://jarvis.example/_next/static/chunk.js', 'no-cors', 'GET'],
      ['https://jarvis.example/decisions', 'same-origin', 'GET'],
    ];
    for (const [url, mode, method] of cases) {
      const event = fetchEvent(url, mode, method);
      w.handlers.fetch!(event);
      expect(event.respondWith, `${method} ${mode} ${url}`).not.toHaveBeenCalled();
    }
    expect(w.fetchCalls).toEqual([]);
  });

  it('o código não tem como guardar uma resposta nem reenviar um pedido', () => {
    const source = read('sw.js');
    expect(source).not.toMatch(/\.put\(/);
    expect(source).not.toMatch(/cache\.add\(/);
    expect(source).not.toMatch(
      /\bsync\b|SyncManager|BackgroundSync|postMessage|indexedDB|localStorage/i,
    );
  });
});
