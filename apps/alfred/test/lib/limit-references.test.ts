/**
 * Os números de REFERÊNCIA dos tetos (G-115): o pacote de planejamento sugeria `ai_costs.daily_cap_cents` e `per_video_max_cents`
 * em `knowledge/ops/limits.yaml`. São dica "a confirmar" na tela dos tetos; quem decide é a tabela `limits` (INV-011).
 */
import { describe, expect, it } from 'vitest';
import { loadLimitReferences, parseLimitReferences } from '../../src/lib/limit-references';

describe('parseLimitReferences', () => {
  it('liga cada número do arquivo ao seu teto, na mesma unidade (centavos)', () => {
    expect(
      parseLimitReferences('ai_costs:\n  daily_cap_cents: 4000\n  per_video_max_cents: 600\n'),
    ).toEqual({ 'ai.daily_cap_cents': 4000, 'ai.video_max_cents': 600 });
  });

  it('o que o arquivo não diz não tem referência (o teto por produto nunca teve número no pacote)', () => {
    expect(parseLimitReferences('ai_costs:\n  daily_cap_cents: 4000\n')).toEqual({
      'ai.daily_cap_cents': 4000,
    });
    expect(parseLimitReferences('autonomy:\n  level: L0\n')).toEqual({});
  });

  it.each([
    ['número negativo', 'ai_costs:\n  daily_cap_cents: -1\n'],
    ['fracionário (dinheiro é inteiro, INV-010)', 'ai_costs:\n  per_video_max_cents: 6.5\n'],
    ['texto', 'ai_costs:\n  daily_cap_cents: muito\n'],
  ])('arquivo inválido: %s', (_label, text) => {
    expect(() => parseLimitReferences(text, 'teste.yaml')).toThrow(/teste\.yaml/);
  });

  it('YAML quebrado e arquivo que não existe dizem qual arquivo', () => {
    expect(() => parseLimitReferences('ai_costs: [\n', 'x.yaml')).toThrow(/x\.yaml: YAML inválido/);
    expect(() => loadLimitReferences('/nao/existe/limits.yaml')).toThrow(
      /\/nao\/existe\/limits\.yaml: não consegui ler/,
    );
  });
});

describe('o arquivo do repositório', () => {
  it('carrega, e o que traz são centavos inteiros', () => {
    const references = loadLimitReferences();
    for (const value of Object.values(references)) {
      expect(Number.isInteger(value) && value >= 0).toBe(true);
    }
    // O pacote nunca sugeriu um teto por produto: não inventamos um.
    expect(references).not.toHaveProperty('ai.cost_per_product_cap_micros');
  });
});
