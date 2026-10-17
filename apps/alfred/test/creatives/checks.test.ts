/**
 * As checagens automáticas de cada vídeo (`creatives/checks.ts`; M5, T-509; ADR-041 ponto 7; RECONCILIATION G-111, G-130). Cada uma tem
 * o caso que passa, o que reprova e (quando medir pode ser impossível) o que fica `unknown`; os arquivos de verdade das fixtures (os
 * mesmos que o `ffprobe` confirma) provam que a ligação com a sonda de MP4 funciona de ponta a ponta. INV-004: nenhuma frase carrega
 * texto do provedor. INV-011: o que ninguém consegue medir NÃO passa sozinho.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHECK_IDS, type CheckId } from '@homefy/contracts';
import type { CreativeScript } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import {
  asksForVoice,
  formatBytes,
  runChecks,
  summarizeChecks,
  type CheckLimits,
  type CheckSubject,
} from '../../src/creatives/checks';
import { loadCreativesConfig } from '../../src/creatives/config';
import type { VisualFindings } from '../../src/creatives/frame-inspector';
import { probeMp4 } from '../../src/creatives/mp4';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { sampleScript } from './support';

/** O mesmo roteiro sem nenhuma fala e sem descrição de voz: um vídeo mudo é o que ele pede. */
const quiet = (script: CreativeScript): CreativeScript => ({
  ...script,
  hook: { ...script.hook, line: '' },
  beats: script.beats.map((beat) => ({ ...beat, spoken: '' })),
  video_brief: { ...script.video_brief, voice: '' },
});

const config = loadCreativesConfig();
const catalog = loadVideoProviders();
const limits = (provider: 'kling' | 'veo' | 'fake' = 'fake'): CheckLimits => ({
  checks: config.checks,
  provider: catalog.get(provider),
});

const CLEAN: VisualFindings = {
  inspector: 'fake-manifest',
  product: 'match',
  text: 'legible',
  brands: 'none',
};

/** Um vídeo bom: 8 s, vertical, com áudio, roteiro pedindo 8 s, tudo limpo. */
function subject(overrides: Partial<CheckSubject> = {}): CheckSubject {
  return {
    name: 'fridge-storage-rack-0000a1b2_c1_h1_v1',
    productionMode: 'PRODUCT_DEMO',
    aiDisclosure: false,
    script: sampleScript({ lengthS: 8 }),
    mediaBytes: 16_281,
    media: {
      container: 'mp4',
      durationMs: 8_000,
      width: 540,
      height: 960,
      videoCodec: 'avc1',
      hasAudio: true,
    },
    visual: CLEAN,
    scriptAudit: { verdict: 'PASS', rules: [] },
    ...overrides,
  };
}

const media = (patch: Partial<NonNullable<CheckSubject['media']>>): CheckSubject['media'] => ({
  ...(subject().media as NonNullable<CheckSubject['media']>),
  ...patch,
});

function resultOf(checks: ReturnType<typeof runChecks>, id: CheckId) {
  const found = checks.find((c) => c.id === id);
  if (!found) throw new Error(`a checagem ${id} não veio`);
  return found;
}

describe('um vídeo bom', () => {
  it('passa nas onze checagens, na ordem do catálogo, cada uma dizendo o que mediu', () => {
    const checks = runChecks(subject(), limits());
    expect(checks.map((c) => c.id)).toEqual([...CHECK_IDS]);
    expect(checks.every((c) => c.result === 'pass')).toBe(true);
    for (const check of checks) expect(check.detail.length).toBeGreaterThan(0);
    expect(resultOf(checks, 'CK-ASPECT').detail).toBe('540×960 (9:16)');
    expect(resultOf(checks, 'CK-DURATION').detail).toBe('8,0 s; o roteiro pediu 8 s');
    expect(summarizeChecks(checks)).toEqual({
      failed: [],
      unknown: [],
      passed: true,
      allPass: true,
    });
  });
});

describe('CK-FORMAT · MP4 com o codec aceito', () => {
  it.each([
    ['H.264 (avc1)', media({}), 'pass'],
    ['H.265 (hvc1): não toca em todo celular', media({ videoCodec: 'hvc1' }), 'fail'],
    ['AV1', media({ videoCodec: 'av01' }), 'fail'],
    ['sem sondagem gravada', null, 'unknown'],
  ] as const)('%s → %s', (_label, probe, expected) => {
    const check = resultOf(runChecks(subject({ media: probe }), limits()), 'CK-FORMAT');
    expect(check.result).toBe(expected);
  });

  it('o contêiner que não é MP4 reprova dizendo qual', () => {
    const probe = {
      ...(media({}) as object),
      container: 'webm',
    } as unknown as CheckSubject['media'];
    const check = resultOf(runChecks(subject({ media: probe }), limits()), 'CK-FORMAT');
    expect(check).toMatchObject({ result: 'fail' });
    expect(check.detail).toMatch(/não é um MP4 \(contêiner webm\)/);
  });

  it('o codec aceito vem de creatives.yaml, não do código', () => {
    const lenient = { ...config.checks, video_codecs: ['avc1', 'hvc1'] };
    const check = resultOf(
      runChecks(subject({ media: media({ videoCodec: 'hvc1' }) }), {
        ...limits(),
        checks: lenient,
      }),
      'CK-FORMAT',
    );
    expect(check.result).toBe('pass');
  });
});

describe('CK-ASPECT · 9:16 dentro da tolerância', () => {
  it.each([
    ['540×960', 540, 960, 'pass'],
    ['1080×1920', 1080, 1920, 'pass'],
    ['uma pequena diferença de arredondamento (1070×1920, 0,9%)', 1070, 1920, 'pass'],
    ['9:16 com 3% a mais de largura (fora dos 2%)', 556, 960, 'fail'],
    ['deitado 960×540', 960, 540, 'fail'],
    ['quadrado 1080×1080', 1080, 1080, 'fail'],
    ['sem dimensões', 0, 0, 'fail'],
  ] as const)('%s → %s', (_label, width, height, expected) => {
    const check = resultOf(
      runChecks(subject({ media: media({ width, height }) }), limits()),
      'CK-ASPECT',
    );
    expect(check.result).toBe(expected);
  });

  it('o desvio e o limite aparecem na frase', () => {
    const check = resultOf(
      runChecks(subject({ media: media({ width: 960, height: 540 }) }), limits()),
      'CK-ASPECT',
    );
    expect(check.detail).toMatch(
      /^960×540: desvio de [\d,]+% da proporção 9:16 \(o limite é 2%\)$/,
    );
  });
});

describe('CK-DURATION · dentro da faixa do provedor e perto do pedido', () => {
  it.each([
    ['exatamente a pedida', 8_000, 'pass'],
    ['1,4 s a mais (tolerância 1,5 s)', 9_400, 'pass'],
    ['1,6 s a mais', 9_600, 'fail'],
    ['1,6 s a menos', 6_400, 'fail'],
    ['1 s (o provedor não gera menos de 5)', 1_000, 'fail'],
    ['arquivo fragmentado: o cabeçalho não diz', 0, 'unknown'],
  ] as const)('%s → %s', (_label, durationMs, expected) => {
    const check = resultOf(
      runChecks(subject({ media: media({ durationMs }) }), limits()),
      'CK-DURATION',
    );
    expect(check.result).toBe(expected);
  });

  it('fora da faixa do provedor reprova pelo motivo certo (mesmo que o roteiro pedisse isso)', () => {
    // O Kling não passa de 10 s: um arquivo de 12 s não é o que ele entrega, mesmo que o roteiro (por defeito) pedisse 12.
    const check = resultOf(
      runChecks(
        subject({
          script: sampleScript({ lengthS: 12 }),
          media: media({ durationMs: 12_000 }),
        }),
        limits('kling'),
      ),
      'CK-DURATION',
    );
    expect(check.result).toBe('fail');
    expect(check.detail).toBe('12,0 s, fora da faixa do provedor (5 a 10 s)');
  });

  it('o pedido que não bate aparece com os dois números', () => {
    const check = resultOf(
      runChecks(subject({ media: media({ durationMs: 10_000 }) }), limits()),
      'CK-DURATION',
    );
    expect(check.detail).toBe('10,0 s; o roteiro pediu 8 s (a tolerância é 1,5 s)');
  });
});

describe('CK-SIZE · um arquivo utilizável', () => {
  it.each([
    ['no piso exato', config.checks.size.min_bytes, 'pass'],
    ['um byte abaixo do piso', config.checks.size.min_bytes - 1, 'fail'],
    ['16 KB (o clipe-modelo da falsa)', 16_281, 'pass'],
    ['no teto exato', config.checks.size.max_bytes, 'pass'],
    ['um byte acima do teto', config.checks.size.max_bytes + 1, 'fail'],
    ['vazio', 0, 'fail'],
  ] as const)('%s → %s', (_label, mediaBytes, expected) => {
    expect(resultOf(runChecks(subject({ mediaBytes }), limits()), 'CK-SIZE').result).toBe(expected);
  });

  it('formata o tamanho em português', () => {
    expect(formatBytes(512)).toBe('512 bytes');
    expect(formatBytes(16_281)).toBe('15,9 KB');
    expect(formatBytes(104_857_600)).toBe('100,0 MB');
  });
});

describe('CK-AUDIO · faixa de áudio quando o roteiro pede voz', () => {
  const silent = media({ hasAudio: false });

  it('o roteiro pede voz e o arquivo é mudo: reprova', () => {
    const check = resultOf(runChecks(subject({ media: silent }), limits()), 'CK-AUDIO');
    expect(check).toEqual({
      id: 'CK-AUDIO',
      result: 'fail',
      detail: 'o roteiro pede voz e o arquivo não tem faixa de áudio',
    });
  });

  it('o roteiro pede voz e há áudio: passa', () => {
    expect(resultOf(runChecks(subject(), limits()), 'CK-AUDIO').result).toBe('pass');
  });

  it('o roteiro não pede voz (sem fala e sem descrição de voz): um vídeo mudo é o que foi pedido', () => {
    const muted = quiet(sampleScript({ lengthS: 8 }));
    expect(asksForVoice(muted)).toBe(false);
    const check = resultOf(
      runChecks(subject({ script: muted, media: silent }), limits()),
      'CK-AUDIO',
    );
    expect(check).toMatchObject({ result: 'pass', detail: 'o roteiro não pede voz' });
  });

  it('uma só descrição de voz no brief já conta como pedir voz', () => {
    const voice = {
      ...quiet(sampleScript({ lengthS: 8 })),
      video_brief: { ...sampleScript({ lengthS: 8 }).video_brief, voice: 'narrador calmo' },
    };
    expect(asksForVoice(voice)).toBe(true);
  });

  it('com a exigência desligada em creatives.yaml o áudio não reprova', () => {
    const off = { ...config.checks, audio: { required_when_voice: false } };
    const check = resultOf(
      runChecks(subject({ media: silent }), { ...limits(), checks: off }),
      'CK-AUDIO',
    );
    expect(check.result).toBe('pass');
  });

  it('sem sondagem não dá para saber: unknown', () => {
    expect(resultOf(runChecks(subject({ media: null }), limits()), 'CK-AUDIO').result).toBe(
      'unknown',
    );
  });
});

describe('CK-SCRIPT · o roteiro pedido não tem frase proibida (a "transcrição" é o pedido, G-111)', () => {
  it('PASS passa; REWORK e BLOCK reprovam e dizem as regras', () => {
    expect(resultOf(runChecks(subject(), limits()), 'CK-SCRIPT').result).toBe('pass');
    const rework = resultOf(
      runChecks(subject({ scriptAudit: { verdict: 'REWORK', rules: ['C1'] } }), limits()),
      'CK-SCRIPT',
    );
    expect(rework).toMatchObject({ result: 'fail' });
    expect(rework.detail).toContain('(C1)');
    const block = resultOf(
      runChecks(subject({ scriptAudit: { verdict: 'BLOCK', rules: ['C4', 'C6'] } }), limits()),
      'CK-SCRIPT',
    );
    expect(block.detail).toContain('(C4, C6)');
  });

  it('a auditoria que não rodou não passa sozinha', () => {
    expect(resultOf(runChecks(subject({ scriptAudit: null }), limits()), 'CK-SCRIPT').result).toBe(
      'unknown',
    );
  });
});

describe('CK-DISCLOSURE · a divulgação de IA combina com o modo (G-116)', () => {
  it.each([
    ['apresentador de IA declarado', 'AI_PRESENTER_DEMO', true, 'pass'],
    ['apresentador de IA SEM divulgação', 'AI_PRESENTER_DEMO', false, 'fail'],
    ['demonstração do produto sem divulgação (o modo não exige)', 'PRODUCT_DEMO', false, 'pass'],
    ['demonstração do produto com divulgação (de sobra, vale)', 'PRODUCT_DEMO', true, 'pass'],
  ] as const)('%s → %s', (_label, productionMode, aiDisclosure, expected) => {
    const check = resultOf(
      runChecks(subject({ productionMode, aiDisclosure }), limits()),
      'CK-DISCLOSURE',
    );
    expect(check.result).toBe(expected);
  });
});

describe('CK-NAME · {produto}_{conceito}_{gancho}_v{n}', () => {
  it.each([
    ['fridge-storage-rack-0000a1b2_c1_h1_v1', 'pass'],
    ['Fridge Rack_c1_h1_v1', 'fail'],
    ['fridge_c1_h1', 'fail'],
    ['fridge_c1_h1_v1.mp4', 'fail'],
  ] as const)('%s → %s', (name, expected) => {
    expect(resultOf(runChecks(subject({ name }), limits()), 'CK-NAME').result).toBe(expected);
  });
});

describe('CK-PRODUCT, CK-TEXT, CK-BRANDS · o que o vídeo mostra (pelo inspetor de quadros)', () => {
  const visual = (patch: Partial<VisualFindings>): VisualFindings => ({ ...CLEAN, ...patch });

  it.each([
    ['CK-PRODUCT', visual({ product: 'mismatch' }), 'fail'],
    ['CK-TEXT', visual({ text: 'garbled' }), 'fail'],
    ['CK-BRANDS', visual({ brands: 'visible' }), 'fail'],
    ['CK-PRODUCT', visual({ product: 'unknown' }), 'unknown'],
    ['CK-TEXT', visual({ text: 'unknown' }), 'unknown'],
    ['CK-BRANDS', visual({ brands: 'unknown' }), 'unknown'],
  ] as const)('%s com %j → %s', (id, findings, expected) => {
    expect(resultOf(runChecks(subject({ visual: findings }), limits()), id).result).toBe(expected);
  });

  it('o resultado do inspetor falso é declarado simulação na frase; o de ninguém, não', () => {
    const simulated = runChecks(subject(), limits());
    for (const id of ['CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS'] as const) {
      expect(resultOf(simulated, id).detail).toMatch(/\(simulado\)$/);
    }
  });

  it('sem inspeção (nada gravado) ou com o inspetor que não existe, as três ficam unknown e dizem por quê', () => {
    for (const visualValue of [
      null,
      {
        ...CLEAN,
        inspector: 'none',
        product: 'unknown',
        text: 'unknown',
        brands: 'unknown',
      } as const,
    ]) {
      const checks = runChecks(subject({ visual: visualValue }), limits());
      for (const id of ['CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS'] as const) {
        const check = resultOf(checks, id);
        expect(check.result).toBe('unknown');
        expect(check.detail).toMatch(/ninguém olhou os quadros/);
      }
      // Nenhuma reprovou, mas também NÃO é um "tudo passou" (INV-011): vai ao dono.
      expect(summarizeChecks(checks)).toMatchObject({
        passed: true,
        allPass: false,
        unknown: ['CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS'],
      });
    }
  });
});

describe('o resumo (G-130): reprovar é `fail`; `unknown` não reprova e não passa', () => {
  it('uma reprovação objetiva derruba `passed`; duas aparecem em ordem', () => {
    const checks = runChecks(
      subject({ media: media({ width: 960, height: 540, hasAudio: false }) }),
      limits(),
    );
    expect(summarizeChecks(checks)).toEqual({
      failed: ['CK-ASPECT', 'CK-AUDIO'],
      unknown: [],
      passed: false,
      allPass: false,
    });
  });

  it('reprovação e desconhecido juntos: continua reprovado', () => {
    const checks = runChecks(
      subject({ media: media({ durationMs: 0, height: 540, width: 960 }), visual: null }),
      limits(),
    );
    const summary = summarizeChecks(checks);
    expect(summary.passed).toBe(false);
    expect(summary.failed).toEqual(['CK-ASPECT']);
    expect(summary.unknown).toEqual(['CK-DURATION', 'CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS']);
  });
});

describe('os arquivos de verdade (as fixtures que o ffprobe confirma) até as checagens', () => {
  const dir = join(import.meta.dirname, '../fixtures/video/media');
  const probed = (file: string): { probe: NonNullable<CheckSubject['media']>; bytes: number } => {
    const bytes = new Uint8Array(readFileSync(join(dir, file)));
    return { probe: probeMp4(bytes), bytes: bytes.byteLength };
  };
  const run = (file: string, lengthSeconds = 8): ReturnType<typeof runChecks> => {
    const { probe, bytes } = probed(file);
    return runChecks(
      subject({
        media: probe,
        mediaBytes: bytes,
        script: sampleScript({ lengthS: lengthSeconds }),
      }),
      limits(),
    );
  };

  it('ok-9x16-8s.mp4 passa em tudo', () => {
    expect(summarizeChecks(run('ok-9x16-8s.mp4'))).toMatchObject({ passed: true, allPass: true });
  });

  it('rotated-9x16-8s.mp4: guardado deitado e girado pela matriz, EXIBIDO em pé, passa em proporção', () => {
    expect(resultOf(run('rotated-9x16-8s.mp4'), 'CK-ASPECT').result).toBe('pass');
  });

  it('moov-last-9x16-8s.mp4 (sem faststart) passa: a ordem das caixas não importa para o anúncio', () => {
    expect(summarizeChecks(run('moov-last-9x16-8s.mp4')).passed).toBe(true);
  });

  it('landscape-8s.mp4 reprova só na proporção', () => {
    expect(summarizeChecks(run('landscape-8s.mp4')).failed).toEqual(['CK-ASPECT']);
  });

  it('silent-9x16-8s.mp4 reprova só no áudio (o roteiro pede voz)', () => {
    expect(summarizeChecks(run('silent-9x16-8s.mp4')).failed).toEqual(['CK-AUDIO']);
  });

  it('short-9x16-1s.mp4 reprova na duração e no tamanho', () => {
    expect(summarizeChecks(run('short-9x16-1s.mp4')).failed).toEqual(['CK-DURATION', 'CK-SIZE']);
  });

  it('fragmented-9x16-8s.mp4 não diz a duração no cabeçalho: unknown, não reprova', () => {
    const summary = summarizeChecks(run('fragmented-9x16-8s.mp4'));
    expect(summary.failed).toEqual([]);
    expect(summary.unknown).toEqual(['CK-DURATION']);
    expect(summary.allPass).toBe(false);
  });
});
