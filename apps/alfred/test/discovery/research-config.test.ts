/**
 * Os números do Research (A11; M14; ADR-057 §4; G-197) vêm de `knowledge/ops/research.yaml`: o carregador valida com zod e recusa arquivo torto.
 * Nenhum limite mora no código; a conta do pacote do dono (preço 6900 → margem 3900 → cpa_max 1950) sai com os números do arquivo.
 */
import { RESEARCH_GATES as CONTRACT_GATES } from '@homefy/contracts/agents';
import { RESEARCH_DECISIONS, RESEARCH_GATES, unitEconomics } from '@homefy/core';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DISCOVERY_RESEARCH_DECISIONS } from '@homefy/contracts';
import {
  loadResearchConfig,
  parseResearchConfig,
  ResearchConfigError,
} from '../../src/discovery/research-config';
import { knowledgePath } from '../../src/lib/resources';

const FILE = readFileSync(knowledgePath('ops', 'research.yaml'), 'utf8');

describe('o carregador de research.yaml', () => {
  it('o arquivo do repositório carrega com os valores iniciais do pacote do dono de 06/11/2026', () => {
    const config = loadResearchConfig();
    expect(config).toEqual({
      enabled: true,
      market: 'US',
      niches: ['home', 'beauty'],
      thresholds: {
        priceBandMinCents: 2900,
        priceBandMaxCents: 5900,
        cpaRatioBps: 5000,
        cpaFloorCents: 1500,
        paymentFeeBps: 300,
        returnsReserveBps: 500,
        testStopMultiple: 2,
        proceedMinScore: 70,
        saturationLeaderActiveAds: 200,
      },
      shortlist: {
        rawListTarget: { min: 30, max: 60 },
        shortlistSize: { min: 10, max: 15 },
        proceedListGoal: 10,
      },
      credits: {
        sessionCeiling: 180,
        huntingBudget: 25,
        perCandidateValidation: 15,
        reducedModeBelow: 360,
      },
    });
    expect(FILE).toMatch(/valores iniciais do pacote do dono de 06\/11\/2026; o dono edita/i);
  });

  it('com os números do arquivo, a conta reproduz o exemplo do pacote (6900 → margem 3900 → cpa_max 1950)', () => {
    const { thresholds } = loadResearchConfig();
    const unit = unitEconomics(
      { priceCents: 6900, productCostCents: 2000, shippingCents: 448 },
      thresholds,
    );
    expect([unit.marginCents, unit.cpaMaxCents]).toEqual([3900, 1950]);
    expect(unit.cpaMaxCents).toBeGreaterThanOrEqual(thresholds.cpaFloorCents);
  });

  it('o número vem do arquivo, não do código: mudar o arquivo muda o limite', () => {
    const changed = parseResearchConfig(
      FILE.replace('cpa_floor_cents: 1500', 'cpa_floor_cents: 2200')
        .replace('proceed_min_score: 70', 'proceed_min_score: 76')
        .replace('enabled: true', 'enabled: false')
        .replace('market: US', 'market: us'),
    );
    expect(changed.thresholds.cpaFloorCents).toBe(2200);
    expect(changed.thresholds.proceedMinScore).toBe(76);
    expect(changed.enabled).toBe(false);
    expect(changed.market).toBe('US');
  });

  it.each([
    ['dinheiro decimal', FILE.replace('min: 2900', 'min: 29.5')],
    ['dinheiro negativo', FILE.replace('cpa_floor_cents: 1500', 'cpa_floor_cents: -1')],
    ['faixa invertida', FILE.replace('min: 2900', 'min: 9900')],
    ['taxa acima de 100%', FILE.replace('payment_fee_bps: 300', 'payment_fee_bps: 10001')],
    ['razão zero', FILE.replace('cpa_ratio_bps: 5000', 'cpa_ratio_bps: 0')],
    [
      'nota mínima fora de 20 a 100',
      FILE.replace('proceed_min_score: 70', 'proceed_min_score: 101'),
    ],
    ['sem nichos', FILE.replace('niches:\n  - home\n  - beauty', 'niches: []')],
    ['campo desconhecido', `${FILE}\nautopilot: true\n`],
    ['bloco faltando', FILE.replace(/credits:[\s\S]*$/, '')],
    [
      'orçamento de caça acima do teto da sessão',
      FILE.replace('hunting_budget: 25', 'hunting_budget: 500'),
    ],
    [
      'campo de escrita do pacote (seguir marcas) não existe aqui',
      `${FILE}\nwinning_hunter_writes:\n  max_tracked_per_session: 5\n`,
    ],
    ['YAML quebrado', 'enabled: [true'],
  ])('recusa: %s', (_name, text) => {
    expect(() => parseResearchConfig(text)).toThrow(ResearchConfigError);
  });

  it('arquivo que não existe: erro claro, sem derrubar quem chama por outro motivo', () => {
    expect(() => loadResearchConfig('/nao/existe/research.yaml')).toThrow(ResearchConfigError);
  });

  it('os portões e as decisões do contrato, da conta e da API são os mesmos', () => {
    expect([...CONTRACT_GATES]).toEqual([...RESEARCH_GATES]);
    expect([...DISCOVERY_RESEARCH_DECISIONS]).toEqual([...RESEARCH_DECISIONS]);
  });
});
