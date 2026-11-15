/**
 * A configuração dos provedores de vídeo, a estimativa de custo e o texto do pedido (M5; ADR-041, pontos 5 e 11; INV-010, INV-011).
 * O arquivo `knowledge/ops/video-providers.yaml` é lido como o Alfred o lê; os inválidos derrubam o boot com TODOS os problemas.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  allowedSeconds,
  loadVideoProviders,
  parseVideoProviders,
  supportsImageToVideo,
  VideoProvidersError,
} from '../../src/creatives/video-providers';
import { estimateVideoCost, secondsFit } from '../../src/connectors/video/pricing';
import {
  buildVideoPrompt,
  MAX_PROMPT_CHARS,
  NEGATIVE_PROMPT,
} from '../../src/connectors/video/prompt';
import { sampleScript } from '../creatives/support';

const FILE = fileURLToPath(
  new URL('../../../../knowledge/ops/video-providers.yaml', import.meta.url),
);
const text = readFileSync(FILE, 'utf8');

const problemsOf = (yaml: string): string[] => {
  try {
    parseVideoProviders(yaml, 'teste.yaml');
  } catch (error) {
    if (error instanceof VideoProvidersError) return error.problems;
    throw error;
  }
  return [];
};

describe('o arquivo do repositório', () => {
  const catalog = loadVideoProviders(FILE);

  it('os provedores de verdade nascem SEM licença comercial confirmada e SEM verificação (P3)', () => {
    for (const id of ['kling', 'veo', 'dreamina'] as const) {
      expect(catalog.get(id).commercial_use_ok).toBe(false);
      expect(catalog.get(id).verified).toBe(false);
    }
  });

  it('a Dreamina cobra em créditos: o preço por segundo é créditos por segundo × preço do crédito do dono (INV-010; ADR-050)', () => {
    const dreamina = catalog.get('dreamina');
    expect(dreamina.credits).toEqual({ usd_micros_per_credit: 2500, credits_per_second: 185 });
    expect(dreamina.price_per_second_usd_micros).toBe(185 * 2500);
    expect(estimateVideoCost(dreamina, 10).usdMicros).toBe(4_625_000);
    // Os limites lidos de `model list` (CLI 1.2.0): Seedance 2.5 de 4 a 30 s, 720p no final; nenhum endereço (fala pela CLI do executor).
    expect(dreamina).toMatchObject({
      min_seconds: 4,
      max_seconds: 30,
      base_url: null,
      download_hosts: [],
    });
    expect(dreamina.options).toMatchObject({
      model: 'seedance_2.5',
      resolution: '720p',
      prompt_max_chars: 15000,
    });
    expect(allowedSeconds(dreamina)).toHaveLength(27);
  });

  it('só a falsa de processo nasce liberada, sem endereço e sem hosts de download (INV-013)', () => {
    const fake = catalog.get('fake');
    expect(fake).toMatchObject({ commercial_use_ok: true, base_url: null, download_hosts: [] });
  });

  it('as durações que a API aceita: Kling 5 ou 10; Veo 4, 6 ou 8; a falsa, qualquer inteiro de 5 a 30', () => {
    expect(allowedSeconds(catalog.get('kling'))).toEqual([5, 10]);
    expect(allowedSeconds(catalog.get('veo'))).toEqual([4, 6, 8]);
    expect(allowedSeconds(catalog.get('fake'))).toHaveLength(26);
  });

  it('foto do produto para vídeo: desligado nos dois provedores de verdade até o bake-off, ligado na falsa', () => {
    expect(supportsImageToVideo(catalog.get('kling'))).toBe(false);
    expect(supportsImageToVideo(catalog.get('veo'))).toBe(false);
    expect(supportsImageToVideo(catalog.get('fake'))).toBe(true);
  });

  it('o endereço da Kling e do Veo é https e o do download tem lista (a chave viaja neles)', () => {
    for (const id of ['kling', 'veo'] as const) {
      expect(catalog.get(id).base_url).toMatch(/^https:\/\//);
      expect(catalog.get(id).download_hosts.length).toBeGreaterThan(0);
    }
  });

  it('`withBaseUrl` troca só o endereço de um provedor e não mexe no catálogo original', () => {
    const moved = catalog.withBaseUrl('kling', 'http://127.0.0.1:4040');
    expect(moved.get('kling').base_url).toBe('http://127.0.0.1:4040');
    expect(moved.get('veo')).toEqual(catalog.get('veo'));
    expect(catalog.get('kling').base_url).toBe('https://api-singapore.klingai.com');
  });
});

describe('arquivo inválido derruba o boot com todos os problemas de uma vez', () => {
  it('YAML ilegível', () => {
    expect(problemsOf('providers: [')[0]).toMatch(/YAML inválido/);
  });

  it('chave desconhecida, versão errada e provedor faltando', () => {
    const broken = text
      .replace('version: 1', 'version: 2')
      .replace('mode: std', 'mode: std\n      extra: 1')
      .replace(
        'commercial_use_ok: false # TODO(owner) P3: read the Kling',
        'commercial_use_ok: false\n    surprise: true # TODO(owner) P3: read the Kling',
      );
    const problems = problemsOf(broken);
    expect(problems.join('\n')).toMatch(/version/);
    expect(problems.join('\n')).toMatch(/surprise|Unrecognized/i);
  });

  it('o endereço da Kling e do Veo precisa ser https e o do download não pode ficar vazio', () => {
    const broken = text
      .replace(
        'base_url: https://api-singapore.klingai.com',
        'base_url: http://api-singapore.klingai.com',
      )
      .replace(
        'download_hosts: [".googleapis.com", ".googleusercontent.com"]',
        'download_hosts: []',
      );
    const problems = problemsOf(broken);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('providers.kling.base_url precisa ser um endereço https'),
        expect.stringContaining('providers.veo.download_hosts não pode ser vazio'),
      ]),
    );
  });

  it('a falsa de processo não tem endereço', () => {
    const broken = text.replace(
      /(\n {2}fake:[\s\S]*?)base_url: null/,
      '$1base_url: https://fake.example.com',
    );
    expect(problemsOf(broken).join('\n')).toMatch(/providers\.fake\.base_url deve ser null/);
  });

  it('a Dreamina: preço em créditos OU por segundo, nunca os dois; sem endereço; modelo e resolução obrigatórios', () => {
    const both = text.replace(
      '    credits:\n      usd_micros_per_credit: 2500',
      '    price_per_second_usd_micros: 1000\n    credits:\n      usd_micros_per_credit: 2500',
    );
    expect(problemsOf(both).join('\n')).toMatch(/price_per_second_usd_micros OU credits/);
    const noCredits = text.replace(
      / {4}credits:\n {6}usd_micros_per_credit: 2500[^\n]*\n {6}credits_per_second: 185\n/,
      '    price_per_second_usd_micros: 1000\n',
    );
    expect(problemsOf(noCredits).join('\n')).toMatch(/providers\.dreamina cobra em créditos/);
    const withUrl = text.replace(
      /(\n {2}dreamina:[\s\S]*?)base_url: null/,
      '$1base_url: https://dreamina.capcut.com',
    );
    expect(problemsOf(withUrl).join('\n')).toMatch(/providers\.dreamina fala pela CLI do executor/);
    const noModel = text.replace('      model: seedance_2.5\n', '');
    expect(problemsOf(noModel).join('\n')).toMatch(
      /providers\.dreamina\.options\.model é obrigatório/,
    );
  });

  it('`allowed_seconds` precisa ser crescente e começar e terminar em min e max', () => {
    const unsorted = text.replace('allowed_seconds: [5, 10]', 'allowed_seconds: [10, 5]');
    expect(problemsOf(unsorted).join('\n')).toMatch(/ordem crescente/);
    const mismatch = text.replace('allowed_seconds: [4, 6, 8]', 'allowed_seconds: [4, 6, 7]');
    expect(problemsOf(mismatch).join('\n')).toMatch(
      /o primeiro e o último valor precisam ser min_seconds e max_seconds/,
    );
  });

  it('max_seconds menor que min_seconds', () => {
    const broken = text.replace(
      'min_seconds: 4\n    max_seconds: 8\n    allowed_seconds: [4, 6, 8]',
      'min_seconds: 9\n    max_seconds: 8',
    );
    expect(problemsOf(broken).join('\n')).toMatch(/max_seconds menor que min_seconds/);
  });

  it('preço zero, negativo ou fracionário (dinheiro é inteiro em micro-dólar, INV-010)', () => {
    for (const bad of ['0', '-5', '0.5']) {
      const broken = text.replace(
        'price_per_second_usd_micros: 84000 # Blueprint 8.3: about US$ 0.084',
        `price_per_second_usd_micros: ${bad} # Blueprint 8.3: about US$ 0.084`,
      );
      expect(problemsOf(broken).join('\n')).toMatch(/price_per_second_usd_micros/);
    }
  });

  it('host de download com esquema ou caminho', () => {
    const broken = text.replace(
      'download_hosts: [".klingai.com", ".kling.ai"]',
      'download_hosts: ["https://evil.example.com/x"]',
    );
    expect(problemsOf(broken).join('\n')).toMatch(/download_hosts/);
  });

  it('arquivo que não existe', () => {
    expect(() => loadVideoProviders('/nao/existe/video-providers.yaml')).toThrow(
      VideoProvidersError,
    );
  });
});

describe('estimativa de custo e duração (funções puras, INV-010)', () => {
  const catalog = loadVideoProviders(FILE);

  it('preço por segundo × segundos, em micro-dólar inteiro', () => {
    expect(estimateVideoCost(catalog.get('kling'), 10)).toEqual({
      usdMicros: 840_000,
      seconds: 10,
    });
    expect(estimateVideoCost(catalog.get('veo'), 8)).toEqual({ usdMicros: 3_200_000, seconds: 8 });
  });

  it('duração inválida na estimativa é erro (nunca um número que parece certo)', () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => estimateVideoCost(catalog.get('kling'), bad)).toThrow(RangeError);
    }
  });

  it('`secondsFit` respeita a lista de durações aceitas e o intervalo', () => {
    const kling = catalog.get('kling');
    expect([4, 5, 6, 7, 10, 11].map((s) => secondsFit(kling, s))).toEqual([
      false,
      true,
      false,
      false,
      true,
      false,
    ]);
    const veo = catalog.get('veo');
    expect([3, 4, 5, 6, 7, 8, 9].map((s) => secondsFit(veo, s))).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
    const fake = catalog.get('fake');
    expect([4, 5, 17, 30, 31, 5.5].map((s) => secondsFit(fake, s))).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('o texto do pedido ao provedor', () => {
  it('leva o formato vertical, a duração, a linha do tempo com fala e texto na tela, e o pedido negativo vai à parte', () => {
    const built = buildVideoPrompt(sampleScript({ lengthS: 10 }), 10);
    expect(built.prompt).toContain('Vertical 9:16');
    expect(built.prompt).toContain('exactly 10 seconds');
    expect(built.prompt).toContain('Voiceover: "Still scrubbing by hand?"');
    expect(built.prompt).toContain('On-screen text: "One pass"');
    expect(built.prompt).toContain('Burned-in captions: on');
    expect(built.negativePrompt).toBe(NEGATIVE_PROMPT);
    expect(built.negativePrompt).toMatch(/logo/);
    expect(built.prompt.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
  });

  it('aspas dentro da fala não quebram o texto (viram apóstrofo)', () => {
    const script = sampleScript();
    script.beats[0] = { ...script.beats[0]!, spoken: 'He said "never again"' };
    expect(buildVideoPrompt(script, 10).prompt).toContain(`Voiceover: "He said 'never again'"`);
  });

  it('encurta só a descrição visual quando o roteiro não cabe, e nunca a fala nem o texto na tela', () => {
    const script = sampleScript();
    const long = 'a very long visual description '.repeat(9).slice(0, 290);
    script.beats = script.beats.map((beat) => ({
      ...beat,
      visual: long,
      product_action: 'x'.repeat(120),
    }));
    script.video_brief.shots = Array.from({ length: 3 }, () => 'y'.repeat(120));
    const built = buildVideoPrompt(script, 10);
    expect(built.prompt.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
    expect(built.prompt).toContain('Voiceover: "Still scrubbing by hand?"');
    expect(built.prompt).toContain('On-screen text: "Shop now"');
  });

  it('roteiro que não cabe nem encurtado é erro, não um pedido cortado', () => {
    const script = sampleScript();
    script.beats = script.beats.map((beat) => ({
      ...beat,
      spoken: 'z'.repeat(240),
      on_screen: 'w'.repeat(120),
    }));
    expect(() => buildVideoPrompt(script, 10)).toThrow(RangeError);
  });
});
