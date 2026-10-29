import { RESYNC_EVENT, type StreamEvent } from '@homefy/contracts';
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { describe, expect, it, vi } from 'vitest';
import {
  BACKOFF_MS,
  backoffFor,
  connectEventStream,
  STALE_AFTER_MS,
  type ConnectionStatus,
  type EventSourceLike,
} from '../lib/event-stream';

class FakeSource implements EventSourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  readonly listeners = new Map<string, (event: MessageEvent<string>) => void>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, listener);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.(new Event('open'));
  }
  fail(): void {
    this.onerror?.(new Event('error'));
  }
  emit(type: string, data: unknown, lastEventId = ''): void {
    this.listeners.get(type)?.({
      data: typeof data === 'string' ? data : JSON.stringify(data),
      lastEventId,
    } as MessageEvent<string>);
  }
}

const eventOf = (seq: number): StreamEvent => ({
  seq,
  id: '0197a5c0-0000-7000-8000-000000000001',
  type: 'catalog.synced',
  ts: '2026-10-10T12:00:00.000Z',
  subject: { type: 'catalog', id: 'c-1' },
  actor: 'system',
  correlationId: '0197a5c0-0000-7000-8000-000000000002',
  payload: EVENT_EXAMPLES['catalog.synced'],
});

function harness(overrides: { now?: () => number } = {}) {
  const sources: FakeSource[] = [];
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const events: StreamEvent[] = [];
  const statuses: ConnectionStatus[] = [];
  const onResync = vi.fn();
  const onDisconnected = vi.fn();
  const onReconnected = vi.fn();
  const stream = connectEventStream({
    url: '/api/stream',
    createSource: (url) => {
      const s = new FakeSource(url);
      sources.push(s);
      return s;
    },
    onEvent: (e) => events.push(e),
    onResync,
    onStatus: (s) => statuses.push(s),
    onDisconnected,
    onReconnected,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { cancelled: boolean }).cancelled = true;
    },
    ...overrides,
  });
  const fire = (index = -1) => {
    const t = timers.at(index);
    if (t && !t.cancelled) t.fn();
  };
  return {
    stream,
    sources,
    timers,
    events,
    statuses,
    onResync,
    onDisconnected,
    onReconnected,
    fire,
  };
}

describe('backoffFor', () => {
  it('1, 2, 4, 8, 16 e 30 segundos, e fica em 30', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 50].map(backoffFor)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
    expect(BACKOFF_MS).toHaveLength(6);
  });
});

describe('connectEventStream', () => {
  it('conecta, fica "ao vivo" ao abrir e entrega os eventos validados', () => {
    const h = harness();
    expect(h.statuses).toEqual(['connecting']);
    h.sources[0]?.open();
    h.sources[0]?.emit('catalog.synced', eventOf(7), '7');
    expect(h.statuses).toEqual(['connecting', 'live']);
    expect(h.events).toEqual([eventOf(7)]);
    expect(h.stream.lastEventId).toBe('7');
  });

  it('ignora quadro malformado ou fora do contrato (sem derrubar a conexão)', () => {
    const h = harness();
    h.sources[0]?.open();
    h.sources[0]?.emit('catalog.synced', '{isso não é json');
    h.sources[0]?.emit('catalog.synced', { seq: 'x' });
    expect(h.events).toEqual([]);
    expect(h.sources[0]?.closed).toBe(false);
  });

  it('cai: reconecta com recuo exponencial, levando o último id na URL', () => {
    const h = harness();
    h.sources[0]?.open();
    h.sources[0]?.emit('catalog.synced', eventOf(41), '41');

    h.sources[0]?.fail();
    expect(h.sources[0]?.closed).toBe(true);
    expect(h.statuses.at(-1)).toBe('reconnecting');
    expect(h.timers.find((t) => t.ms === 1000)).toBeDefined();
    h.fire(); // dispara o último temporizador (a nova tentativa)
    expect(h.sources[1]?.url).toBe('/api/stream?lastEventId=41');

    h.sources[1]?.fail();
    expect(h.timers.map((t) => t.ms).filter((ms) => ms < STALE_AFTER_MS)).toEqual([1000, 2000]);
    h.fire();
    h.sources[2]?.fail();
    h.fire();
    h.sources[3]?.fail();
    expect(h.timers.map((t) => t.ms).filter((ms) => ms !== STALE_AFTER_MS)).toEqual([
      1000, 2000, 4000, 8000,
    ]);
  });

  it('o recuo volta a 1 s depois que a conexão abre', () => {
    const h = harness();
    h.sources[0]?.fail();
    h.fire();
    h.sources[1]?.fail();
    h.fire();
    h.sources[2]?.open(); // voltou
    h.sources[2]?.fail();
    expect(h.timers.at(-1)?.ms).toBe(1000);
  });

  it('desconectado por 30 s vira "atrasado" (as decisões ficam desativadas)', () => {
    let clock = 1_000_000;
    const h = harness({ now: () => clock });
    h.sources[0]?.open();
    h.sources[0]?.fail();
    expect(h.statuses.at(-1)).toBe('reconnecting');

    const stale = h.timers.find((t) => t.ms === STALE_AFTER_MS);
    expect(stale).toBeDefined();
    clock += STALE_AFTER_MS;
    stale?.fn();
    expect(h.statuses.at(-1)).toBe('stale');

    h.fire(1); // nova tentativa
    h.sources[1]?.open();
    expect(h.statuses.at(-1)).toBe('live'); // reconectou: some a faixa
  });

  it('avisa a cada queda com o número da tentativa (para conferir se a sessão ainda vale)', () => {
    const h = harness();
    h.sources[0]?.fail();
    h.fire();
    h.sources[1]?.fail();
    expect(h.onDisconnected.mock.calls.map((c) => c[0])).toEqual([0, 1]);
  });

  it('voltou de uma queda: pede para reler os dados, mesmo sem nenhum id guardado', () => {
    const h = harness();
    h.sources[0]?.open(); // nenhum evento chegou: não há Last-Event-ID para a Alfred reenviar
    expect(h.stream.lastEventId).toBeNull();
    h.sources[0]?.fail();
    h.fire();
    expect(h.sources[1]?.url).toBe('/api/stream');
    expect(h.onReconnected).not.toHaveBeenCalled(); // ainda não abriu

    h.sources[1]?.open();
    expect(h.onReconnected).toHaveBeenCalledTimes(1);
    expect(h.onResync).not.toHaveBeenCalled(); // `resync` é do servidor; releitura por queda é outro motivo
  });

  it('a primeira conexão, e as seguintes sem queda, não pedem releitura', () => {
    const h = harness();
    h.sources[0]?.open();
    expect(h.onReconnected).not.toHaveBeenCalled();
  });

  it('resync: avisa para invalidar tudo e guarda o id do topo', () => {
    const h = harness();
    h.sources[0]?.open();
    h.sources[0]?.emit(RESYNC_EVENT, { seq: 900 }, '900');
    expect(h.onResync).toHaveBeenCalledTimes(1);
    expect(h.stream.lastEventId).toBe('900');
  });

  it('close() encerra a conexão e cancela as tentativas pendentes', () => {
    const h = harness();
    h.sources[0]?.fail();
    h.stream.close();
    h.fire(); // a tentativa agendada foi cancelada
    expect(h.sources).toHaveLength(1);
    h.sources[0]?.fail();
    expect(h.sources).toHaveLength(1);
  });
});
