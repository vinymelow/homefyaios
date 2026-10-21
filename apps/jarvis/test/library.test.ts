import { describe, expect, it, vi } from 'vitest';
import {
  copyText,
  formatBytes,
  groupByProduct,
  pageDownloadUrl,
  statusLabel,
  videoDownloadUrl,
} from '../lib/library';

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [1024, '1 KB'],
    [1536, '1,5 KB'],
    [40_960, '40 KB'],
    [1_572_864, '1,5 MB'],
    [3 * 1024 ** 3, '3 GB'],
  ])('%i → %s', (bytes, text) => expect(formatBytes(bytes)).toBe(text));
});

describe('downloads: link GET da mesma origem, id escapado', () => {
  it('página e vídeo', () => {
    expect(pageDownloadUrl('abc')).toBe('/api/library/pages/abc/download');
    expect(videoDownloadUrl('abc')).toBe('/api/creatives/abc/media?download=1');
    expect(pageDownloadUrl('a/b?c')).toBe('/api/library/pages/a%2Fb%3Fc/download');
  });
});

describe('statusLabel', () => {
  it('traduz o que conhece e devolve o resto como veio', () => {
    expect(statusLabel('page', 'audited')).toBe('Auditado');
    expect(statusLabel('video', 'in_review')).toBe('Na sua revisão');
    expect(statusLabel('image', 'approved')).toBe('Aprovada: entra na página');
    expect(statusLabel('image', 'algo_novo')).toBe('algo_novo');
    expect(statusLabel('page', 'algo_novo')).toBe('algo_novo');
  });
});

describe('groupByProduct', () => {
  it('agrupa na ordem em que cada produto aparece, mantendo a ordem dos itens', () => {
    const items = [
      { productId: 'a', productTitle: 'A', v: 2 },
      { productId: 'b', productTitle: 'B', v: 1 },
      { productId: 'a', productTitle: 'A', v: 1 },
    ];
    const groups = groupByProduct(items);
    expect(groups.map((g) => [g.productId, g.items.map((i) => i.v)])).toEqual([
      ['a', [2, 1]],
      ['b', [1]],
    ]);
  });
});

describe('copyText', () => {
  it('copia quando a área de transferência existe', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const select = vi.fn();
    await expect(copyText('x', select)).resolves.toBe('copied');
    expect(writeText).toHaveBeenCalledWith('x');
    expect(select).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('cai em "selecionar" se ela falta ou recusa', async () => {
    const select = vi.fn();
    vi.stubGlobal('navigator', {});
    await expect(copyText('x', select)).resolves.toBe('selected');
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) },
    });
    await expect(copyText('x', select)).resolves.toBe('selected');
    expect(select).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
