import { describe, expect, it } from 'vitest';
import { ApiError } from '../lib/api';
import {
  batchCountsLine,
  batchRequestError,
  daysRunningLabel,
  reviewsLabel,
  safeHttpUrl,
  triggerLabel,
} from '../lib/discovery';

describe('safeHttpUrl (INV-004)', () => {
  it('aceita só http e https', () => {
    expect(safeHttpUrl('https://loja.example/p')).toBe('https://loja.example/p');
    expect(safeHttpUrl('http://loja.example')).toBe('http://loja.example/');
    expect(safeHttpUrl('  https://loja.example/p  ')).toBe('https://loja.example/p');
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<b>x</b>',
    'vbscript:x',
    'file:///etc/passwd',
    'ftp://x.example',
    '//x.example',
    '/relativo',
    'x.example/sem-esquema',
    'https://user:pass@x.example',
    '',
    'texto solto',
  ])('recusa %j', (value) => {
    expect(safeHttpUrl(value)).toBeNull();
  });
});

describe('textos', () => {
  it('traduz os gatilhos conhecidos e deixa os outros como vieram', () => {
    expect(triggerLabel('scarcity')).toBe('escassez');
    expect(triggerLabel('bundle')).toBe('kit/combo');
    expect(triggerLabel('free_shipping')).toBe('frete grátis');
    expect(triggerLabel('algo_novo')).toBe('algo_novo');
    // Chave herdada do Object não é gatilho conhecido.
    expect(triggerLabel('constructor')).toBe('constructor');
  });

  it('conta com singular e plural', () => {
    const batch = { recommended: 1, found: 1, target: 10 } as Parameters<typeof batchCountsLine>[0];
    expect(batchCountsLine(batch)).toBe('1 recomendado de 1 achado (alvo 10)');
    expect(batchCountsLine({ ...batch, recommended: 0, found: 3 })).toBe(
      '0 recomendados de 3 achados (alvo 10)',
    );
    expect(daysRunningLabel(0)).toBe('menos de 1 dia');
    expect(daysRunningLabel(1)).toBe('1 dia');
    expect(daysRunningLabel(73)).toBe('73 dias');
  });

  it('reviews', () => {
    expect(reviewsLabel(false, null)).toBe('não');
    expect(reviewsLabel(true, 12)).toBe('sim (12)');
    expect(reviewsLabel(true, null)).toBe('sim, sem contagem');
  });

  it('os erros do pedido de lote, em português', () => {
    expect(batchRequestError(new ApiError(409, 'discovery.batch_pending', 'x'))).toBe(
      'Já tem um lote na fila. Espere ele começar.',
    );
    expect(batchRequestError(new ApiError(503, 'discovery.unavailable', 'x'))).toBe(
      'A descoberta ainda não está ligada.',
    );
    expect(batchRequestError(new ApiError(500, 'internal', 'Falhou.'))).toBe('Falhou.');
    expect(batchRequestError(new Error('boom'))).toBe('Algo deu errado.');
  });
});
