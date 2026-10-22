import { describe, expect, it } from 'vitest';
import { DEFAULT_QUEUE_POLL_SECONDS, queuePollSeconds } from '../../src/lib/queue-poll';

describe('QUEUE_POLL_SECONDS', () => {
  it('sem valor, vale o padrão da Alfred (1 s, metade do padrão do pg-boss)', () => {
    expect(queuePollSeconds({})).toBe(DEFAULT_QUEUE_POLL_SECONDS);
    expect(queuePollSeconds({ QUEUE_POLL_SECONDS: '  ' })).toBe(1);
  });

  it('aceita de 0,5 a 10 segundos', () => {
    expect(queuePollSeconds({ QUEUE_POLL_SECONDS: '0.5' })).toBe(0.5);
    expect(queuePollSeconds({ QUEUE_POLL_SECONDS: '10' })).toBe(10);
  });

  it.each(['0.4', '11', 'abc', '-1', 'NaN'])('recusa %s com uma frase que diz a faixa', (value) => {
    expect(() => queuePollSeconds({ QUEUE_POLL_SECONDS: value })).toThrow(/0,5 a 10/);
  });
});
