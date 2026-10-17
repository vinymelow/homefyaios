/**
 * O inspetor de quadros (`creatives/frame-inspector.ts` e o falso de `connectors/video/fake/inspector.ts`; M5, T-509; ADR-041 ponto 7).
 * O falso lê o manifesto que o provedor falso embute no arquivo e só existe com `CONNECTORS_MODE=fake` (INV-013); o que existe de
 * verdade hoje não olha nada e devolve `unknown` (INV-011: o que ninguém viu não passa sozinho). INV-004: o arquivo é dado de fora,
 * e um arquivo estranho vira `unknown`, nunca uma exceção do executor.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createExecutorInspector,
  type VideoWriteConfig,
} from '../../src/connectors/video/writer-access';
import { CLEAN_MANIFEST, embedManifest, FakeFrameInspector } from '../../src/connectors/video/fake';
import {
  parseVisual,
  UnavailableFrameInspector,
  unknownFindings,
  visualSourceOf,
} from '../../src/creatives/frame-inspector';
import { probeMp4 } from '../../src/creatives/mp4';

const OK = new Uint8Array(
  readFileSync(join(import.meta.dirname, '../fixtures/video/media/ok-9x16-8s.mp4')),
);
const video = (bytes: Uint8Array) => ({ bytes, probe: probeMp4(bytes) });

describe('o inspetor falso lê o manifesto do arquivo', () => {
  const inspector = new FakeFrameInspector();

  it('um vídeo limpo: produto certo, texto legível, nenhuma marca', async () => {
    expect(await inspector.inspect(video(embedManifest(OK, CLEAN_MANIFEST)))).toEqual({
      inspector: 'fake-manifest',
      product: 'match',
      text: 'legible',
      brands: 'none',
    });
  });

  it('cada defeito aparece no campo certo', async () => {
    expect(
      await inspector.inspect(video(embedManifest(OK, { ...CLEAN_MANIFEST, product: 'mismatch' }))),
    ).toMatchObject({ product: 'mismatch', text: 'legible', brands: 'none' });
    expect(
      await inspector.inspect(video(embedManifest(OK, { ...CLEAN_MANIFEST, text: 'garbled' }))),
    ).toMatchObject({ product: 'match', text: 'garbled' });
    expect(
      await inspector.inspect(video(embedManifest(OK, { ...CLEAN_MANIFEST, brands: 'visible' }))),
    ).toMatchObject({ brands: 'visible' });
  });

  it('um MP4 sem manifesto (não foi a falsa que o fez) é `unknown`, nunca um "tudo certo" inventado', async () => {
    expect(await inspector.inspect(video(OK))).toEqual(unknownFindings('fake-manifest'));
  });

  it('um manifesto estragado também é `unknown`', async () => {
    const broken = embedManifest(OK, CLEAN_MANIFEST);
    // Troca uma letra de dentro do JSON: o manifesto deixa de ser lido, o arquivo continua um MP4.
    const at = broken.length - 6;
    broken[at] = 0x7e;
    expect(await inspector.inspect(video(broken))).toEqual(unknownFindings('fake-manifest'));
  });
});

describe('o inspetor que existe de verdade hoje não olha os quadros', () => {
  it('tudo `unknown`, e declara quem respondeu', async () => {
    const inspector = new UnavailableFrameInspector();
    expect(inspector.id).toBe('none');
    expect(await inspector.inspect()).toEqual({
      inspector: 'none',
      product: 'unknown',
      text: 'unknown',
      brands: 'unknown',
    });
  });
});

describe('o executor escolhe o inspetor pelo modo dos conectores (INV-013)', () => {
  const fake: VideoWriteConfig = { mode: 'fake', provider: 'fake' };
  const real: VideoWriteConfig = {
    mode: 'real',
    provider: 'veo',
    apiKeyWrite: 'a'.repeat(8) + 'b'.repeat(8),
  };

  it('modo falso: o inspetor do manifesto; modo real e sem provedor: ninguém olha', () => {
    expect(createExecutorInspector(fake)).toBeInstanceOf(FakeFrameInspector);
    expect(createExecutorInspector(real)).toBeInstanceOf(UnavailableFrameInspector);
    expect(createExecutorInspector(null)).toBeInstanceOf(UnavailableFrameInspector);
  });
});

describe('o que o banco guardou em `creatives.visual`', () => {
  it('lê a forma conhecida e rejeita o resto (campo a mais, valor fora da lista, lixo)', () => {
    const valid = { inspector: 'fake-manifest', product: 'match', text: 'legible', brands: 'none' };
    expect(parseVisual(valid)).toEqual(valid);
    expect(parseVisual({ ...valid, extra: 1 })).toBeNull();
    expect(parseVisual({ ...valid, product: 'maybe' })).toBeNull();
    expect(parseVisual(null)).toBeNull();
    expect(parseVisual('visual')).toBeNull();
  });

  it('diz de onde vem o resultado para a tela não mentir', () => {
    expect(visualSourceOf(null)).toBeNull();
    expect(visualSourceOf(unknownFindings('none'))).toBe('unavailable');
    expect(visualSourceOf(unknownFindings('fake-manifest'))).toBe('simulated');
  });
});
