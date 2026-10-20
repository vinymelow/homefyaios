/**
 * `knowledge/ops/creatives.yaml` (M5; ADR-041 ponto 11): os parâmetros do fluxo de criativos vivem em arquivo revisado, nunca fixos no
 * código, e um arquivo inválido ou incompleto impede o boot com a lista de TODOS os problemas (como os de canais e de provedores).
 * Nenhum valor em dinheiro mora aqui: os três tetos são do dono e, sem eles, nada que gasta acontece (INV-011).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CreativesConfigError,
  loadCreativesConfig,
  parseCreativesConfig,
} from '../../src/creatives/config';
import { knowledgePath } from '../../src/lib/resources';

const REAL = readFileSync(knowledgePath('ops', 'creatives.yaml'), 'utf8');

/** Troca um trecho do arquivo real; falha se o trecho não existir (o teste não pode passar à toa). */
function mutate(from: string, to: string): string {
  expect(REAL, `o arquivo real não tem o trecho: ${from}`).toContain(from);
  return REAL.replace(from, to);
}

function problemsOf(text: string): string[] {
  try {
    parseCreativesConfig(text, 'teste.yaml');
  } catch (error) {
    if (error instanceof CreativesConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe('o arquivo do repositório', () => {
  const config = loadCreativesConfig();

  it('a primeira rodada é 5 conceitos × 3 ganchos = 15 vídeos por produto (G-101, Q-13a)', () => {
    expect(config.round).toEqual({ concepts: 5, hooks_per_concept: 3, proposal_ttl_hours: 48 });
  });

  it('o início automático depois de publicar vem DESLIGADO (G-107) e o provedor padrão é o Kling, nunca o falso', () => {
    expect(config.autostart_after_publish).toBe(false);
    expect(config.default_provider).toBe('kling');
  });

  it('precisa de 3 aprovados para o teste de anúncios (G-108) e a amostragem segue o Blueprint (G-109)', () => {
    expect(config.min_approved_for_test).toBe(3);
    expect(config.sampling).toEqual({
      first_per_category: 20,
      sample_pct: 20,
      escalate_if_rejected_pct: 25,
      escalate_window: 10,
    });
  });

  it('o Auditor de cada vídeo tenta 5 vezes, com pausas de 2 min, 10 min, 30 min e 1 h, numa janela de 24 h (G-131)', () => {
    expect(config.audit).toEqual({
      retry_after_seconds: [120, 600, 1800, 3600],
      window_hours: 24,
      stale_after_minutes: 20,
    });
  });

  it('os limiares das checagens: MP4 com H.264, 9:16, 1,5 s de tolerância na duração, tamanho e áudio da voz', () => {
    expect(config.checks).toEqual({
      video_codecs: ['avc1'],
      aspect: { width: 9, height: 16, tolerance_pct: 2 },
      duration: { tolerance_seconds: 1.5 },
      size: { min_bytes: 10_000, max_bytes: 104_857_600 },
      audio: { required_when_voice: true },
    });
    expect(config.video.proposal_ttl_hours).toBe(48);
  });

  it('não tem dinheiro: os três tetos moram na tabela limits, definidos pelo dono (P8)', () => {
    // O cabeçalho cita os nomes dos tetos para dizer onde eles estão; o que não pode existir é uma CHAVE de dinheiro no arquivo.
    const semComentarios = REAL.split('\n')
      .map((line) => line.replace(/#.*$/, ''))
      .join('\n');
    expect(semComentarios).not.toMatch(/cents|micros|usd|daily_cap|cost_per_product/i);
  });
});

describe('arquivo inválido impede o boot, com a lista dos problemas', () => {
  it.each([
    [
      'uma chave que não existe (o arquivo é estrito)',
      mutate('version: 1', 'version: 1\nextra: 1'),
      /extra/,
    ],
    ['a versão do arquivo', mutate('version: 1', 'version: 2'), /version/],
    [
      'rodada com mais conceitos do que o contrato do brief aceita',
      mutate('concepts: 5 # 2 to 5', 'concepts: 9'),
      /round\.concepts/,
    ],
    [
      'rodada com um conceito só (uma rodada compara ideias)',
      mutate('concepts: 5 # 2 to 5', 'concepts: 1'),
      /round\.concepts/,
    ],
    [
      'ganchos por conceito diferentes de 3',
      mutate('hooks_per_concept: 3 #', 'hooks_per_concept: 2 #'),
      /hooks_per_concept/,
    ],
    [
      'o provedor falso como padrão',
      mutate('default_provider: kling', 'default_provider: fake'),
      /provedor falso só existe com conectores falsos/,
    ],
    [
      'um provedor que não existe',
      mutate('default_provider: kling', 'default_provider: runway'),
      /default_provider/,
    ],
    [
      'mais aprovados do que a rodada tem vídeos',
      mutate('min_approved_for_test: 3', 'min_approved_for_test: 16'),
      /min_approved_for_test/,
    ],
    [
      'zero aprovados (aprovar por omissão)',
      mutate('min_approved_for_test: 3', 'min_approved_for_test: 0'),
      /min_approved_for_test/,
    ],
    [
      'percentual fora de 0 a 100',
      mutate('sample_pct: 20', 'sample_pct: 120'),
      /sampling\.sample_pct/,
    ],
    [
      'tamanho mínimo maior que o máximo',
      mutate('min_bytes: 10000', 'min_bytes: 999999999'),
      /min_bytes precisa ser menor que max_bytes/,
    ],
    [
      'sem o prazo do pedido de vídeo',
      mutate('before it expires.\n  proposal_ttl_hours: 48\n', 'before it expires.\n'),
      /video/,
    ],
    [
      'sem o prazo do cartão da rodada',
      mutate(
        'the earlier of the two wins.\n  proposal_ttl_hours: 48\n',
        'the earlier of the two wins.\n',
      ),
      /round\.proposal_ttl_hours/,
    ],
    [
      'uma pausa negativa entre as tentativas do Auditor',
      mutate('[120, 600, 1800, 3600]', '[120, -5]'),
      /audit\.retry_after_seconds/,
    ],
    [
      'janela de tentativas de zero horas (nada contaria)',
      mutate('window_hours: 24', 'window_hours: 0'),
      /audit\.window_hours/,
    ],
    ['sem o bloco do Auditor', mutate('audit:', 'auditoria:'), /audit/],
    ['YAML quebrado', 'round: [\n', /YAML inválido/],
  ])('%s', (_label, text, pattern) => {
    const problems = problemsOf(text);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toMatch(pattern);
    expect(() => parseCreativesConfig(text, 'teste.yaml')).toThrow(CreativesConfigError);
  });

  it('junta TODOS os problemas, não só o primeiro', () => {
    const text = mutate(
      'autostart_after_publish: false',
      'autostart_after_publish: talvez',
    ).replace('sample_pct: 20', 'sample_pct: -3');
    const problems = problemsOf(text);
    expect(problems.length).toBeGreaterThanOrEqual(2);
    expect(problems.join('\n')).toMatch(/autostart_after_publish/);
    expect(problems.join('\n')).toMatch(/sample_pct/);
  });

  it('arquivo que não existe também impede o boot, dizendo qual', () => {
    expect(() => loadCreativesConfig('/nao/existe/creatives.yaml')).toThrow(
      /\/nao\/existe\/creatives\.yaml: não consegui ler/,
    );
  });
});
