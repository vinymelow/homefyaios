/**
 * Apoio dos testes do conector da Shopify: um relógio virtual (o tempo anda quando alguém "dorme", sem esperar de
 * verdade) e a Shopify falsa ligada a ele.
 */
import { createFakeShopify, type FakeShopify } from '../../src/connectors/shopify/fake';
import type { FakeShopifyServerOptions } from '../../src/connectors/shopify/fake/server';
import type { ShopifyReaderOptions } from '../../src/connectors/shopify/client';
import type { ShopifyWriterOptions } from '../../src/connectors/shopify/writer';
import { captureLogger } from '../helpers';

export class VirtualClock {
  t = Date.UTC(2026, 9, 10, 12, 0, 0);
  readonly slept: number[] = [];
  readonly now = (): number => this.t;
  readonly sleep = (ms: number): Promise<void> => {
    this.slept.push(ms);
    this.t += ms;
    return Promise.resolve();
  };
  advance(ms: number): void {
    this.t += ms;
  }
  get totalSleptMs(): number {
    return this.slept.reduce((sum, ms) => sum + ms, 0);
  }
}

export interface FakeRig extends FakeShopify {
  clock: VirtualClock;
  log: ReturnType<typeof captureLogger>;
}

export function makeFake(
  options: {
    server?: FakeShopifyServerOptions;
    reader?: Partial<ShopifyReaderOptions>;
    writer?: Partial<ShopifyWriterOptions>;
  } = {},
): FakeRig {
  const clock = new VirtualClock();
  const log = captureLogger();
  const fake = createFakeShopify({
    server: { now: clock.now, ...options.server },
    reader: { now: clock.now, sleep: clock.sleep, logger: log, ...options.reader },
    writer: { now: clock.now, sleep: clock.sleep, logger: log, ...options.writer },
  });
  return { ...fake, clock, log };
}
