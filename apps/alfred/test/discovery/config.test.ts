/**
 * Os parâmetros do lote vêm de arquivo (ADR-044 §9; G-157). Sem o bloco `research` o carregador recusa: sem o teto, nada roda (INV-011).
 */
import { describe, expect, it } from 'vitest';
import {
  DiscoveryConfigError,
  loadDiscoveryConfig,
  parseDiscoveryConfig,
} from '../../src/discovery/config';
import { DISCOVERY_QUEUE_SPECS, DiscoveryJob } from '../../src/discovery/queues';
import { allQueueSpecs } from '../../src/queues';

const LIMITS = `research:
  weekly_target: 10
  monthly_cap: 40
  batch_day: sunday
  max_searches_per_batch: 60
  min_credits_to_run: 1
`;
const DISCOVERY = `market: us
batch_at: '07:00'
kinds: [product]
terms: [kitchen gadget]
max_candidates_per_batch: 25
page_timeout_ms: 15000
competitors:
  proposal_ttl_hours: 48
  max_competitors: 8
  min_ad_days: 30
`;

describe('o carregador dos parâmetros do lote', () => {
  it('os arquivos do repositório carregam: 10 por semana, 40 por mês, domingo', () => {
    const config = loadDiscoveryConfig();
    expect(config).toMatchObject({
      weeklyTarget: 10,
      monthlyCap: 40,
      batchDay: 'sunday',
      batchAt: '07:00',
      market: 'US',
    });
    expect(config.terms.length).toBeGreaterThan(0);
  });

  it('o mercado é normalizado e os números vêm do arquivo, não do código', () => {
    const c = parseDiscoveryConfig(LIMITS.replace('10', '7'), DISCOVERY);
    expect(c.weeklyTarget).toBe(7);
    expect(c.market).toBe('US');
  });

  it('sem o bloco `research`, recusa (sem o teto, nada roda)', () => {
    expect(() => parseDiscoveryConfig('autonomy: {}\n', DISCOVERY)).toThrow(DiscoveryConfigError);
  });

  it('valor fora da faixa ou chave desconhecida é recusado', () => {
    expect(() =>
      parseDiscoveryConfig(LIMITS.replace('weekly_target: 10', 'weekly_target: 0'), DISCOVERY),
    ).toThrow(/weekly_target/);
    expect(() => parseDiscoveryConfig(LIMITS + '  extra: 1\n', DISCOVERY)).toThrow(
      DiscoveryConfigError,
    );
    expect(() => parseDiscoveryConfig(LIMITS, DISCOVERY + 'surpresa: 1\n')).toThrow(
      DiscoveryConfigError,
    );
  });
});

describe('a fila do lote', () => {
  it('não tem tentativa automática (repetir gastaria crédito de novo) e entra em allQueueSpecs', () => {
    expect(DISCOVERY_QUEUE_SPECS[0]).toMatchObject({ name: 'discovery.batch', retryLimit: 0 });
    expect(allQueueSpecs().map((q) => q.name)).toContain('discovery.batch');
  });

  it('o job é estrito: campo a mais é erro; a consulta é dado limitado', () => {
    expect(DiscoveryJob.safeParse({ trigger: 'weekly' }).success).toBe(true);
    expect(DiscoveryJob.safeParse({ trigger: 'weekly', extra: 1 }).success).toBe(false);
    expect(DiscoveryJob.safeParse({ trigger: 'manual', query: 'x'.repeat(201) }).success).toBe(
      false,
    );
  });
});
