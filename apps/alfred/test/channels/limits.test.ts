/**
 * Os números dos canais (`knowledge/ops/limits.yaml` e `knowledge/ops/channels.yaml`; ADR-039 pontos 6 e 9; G-79, G-93): cota,
 * silêncio e janelas. Arquivo errado derruba o boot com a lista completa; o fuso do dono tem uma fonte só em tempo de execução.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ChannelLimitsError, loadChannelLimits } from '../../src/channels/limits';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const GOOD_LIMITS = `
autonomy:
  level: L0
  owner_timezone: Europe/Lisbon
  cards_per_day_max: 5
  quiet_hours_owner: { from: "23:00", to: "08:00" }
ai_costs:
  daily_cap_cents: 4000
`;
const GOOD_CHANNELS = `
briefing_times_owner: ["20:00", "08:30", "20:00"]
`;

function file(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'homefy-limits-'));
  dirs.push(dir);
  const path = join(dir, 'arquivo.yaml');
  writeFileSync(path, text);
  return path;
}
const filesOf = (limits: string, channels: string = GOOD_CHANNELS) => ({
  limits: file(limits),
  channels: file(channels),
});

const problemsOf = (
  limits: string,
  tz = 'Europe/Lisbon',
  channels: string = GOOD_CHANNELS,
): string[] => {
  try {
    loadChannelLimits(tz, filesOf(limits, channels));
  } catch (error) {
    if (error instanceof ChannelLimitsError) return error.problems;
    throw error;
  }
  return [];
};

describe('o arquivo do repositório', () => {
  it('os arquivos do repositório valem como estão: 5 cartões por dia, silêncio de 23:00 a 08:00 e briefings às 08:30 e 20:00 em Lisboa', () => {
    expect(loadChannelLimits('Europe/Lisbon')).toEqual({
      ownerTimeZone: 'Europe/Lisbon',
      cardsPerDayMax: 5,
      quietHours: { from: '23:00', to: '08:00' },
      briefingTimes: ['08:30', '20:00'],
      aiDailyCapCents: 4000,
    });
  });

  it('o resultado é imutável', () => {
    const limits = loadChannelLimits('Europe/Lisbon');
    expect(Object.isFrozen(limits)).toBe(true);
    expect(Object.isFrozen(limits.briefingTimes)).toBe(true);
    expect(Object.isFrozen(limits.quietHours)).toBe(true);
  });
});

describe('leitura', () => {
  it('os horários saem em ordem e sem repetição', () => {
    expect(loadChannelLimits('Europe/Lisbon', filesOf(GOOD_LIMITS)).briefingTimes).toEqual([
      '08:30',
      '20:00',
    ]);
  });

  it('o teto de IA pode estar por definir (TODO do dono): fica nulo', () => {
    const without = GOOD_LIMITS.replace(/ai_costs:[\s\S]*$/, '');
    expect(loadChannelLimits('Europe/Lisbon', filesOf(without)).aiDailyCapCents).toBeNull();
  });

  it('o teto zero é um teto (não é "sem teto")', () => {
    const zero = GOOD_LIMITS.replace('4000', '0');
    expect(loadChannelLimits('Europe/Lisbon', filesOf(zero)).aiDailyCapCents).toBe(0);
  });
});

describe('o que derruba o boot, com a lista completa', () => {
  it('arquivo que não existe ou YAML quebrado', () => {
    expect(() =>
      loadChannelLimits('Europe/Lisbon', {
        limits: '/nao/existe/limits.yaml',
        channels: file(GOOD_CHANNELS),
      }),
    ).toThrow(ChannelLimitsError);
    expect(problemsOf('autonomy: [isto: não: fecha')[0]).toMatch(/não consegui ler/);
    expect(problemsOf(GOOD_LIMITS, 'Europe/Lisbon', '{ isto: não: fecha')[0]).toMatch(
      /não consegui ler/,
    );
  });

  it('os dois arquivos com problema: a lista traz os problemas dos dois, de uma vez', () => {
    const problems = problemsOf(
      'autonomy:\n  owner_timezone: Europe/Lisbon\n',
      'Europe/Lisbon',
      'briefing_times_owner: []',
    );
    expect(problems.join('\n')).toContain('autonomy.cards_per_day_max');
    expect(problems.join('\n')).toContain('autonomy.quiet_hours_owner');
    expect(problems.join('\n')).toContain('briefing_times_owner');
  });

  it('cota fora dos limites, hora inválida e lista de janelas vazia', () => {
    expect(
      problemsOf(GOOD_LIMITS.replace('cards_per_day_max: 5', 'cards_per_day_max: 0')).join(),
    ).toContain('cards_per_day_max');
    expect(
      problemsOf(GOOD_LIMITS.replace('cards_per_day_max: 5', 'cards_per_day_max: 2.5')).join(),
    ).toContain('cards_per_day_max');
    expect(problemsOf(GOOD_LIMITS.replace('"08:00" }', '"25:00" }')).join()).toContain('HH:MM');
    expect(problemsOf(GOOD_LIMITS, 'Europe/Lisbon', 'briefing_times_owner: []').join()).toContain(
      'briefing_times_owner',
    );
    expect(
      problemsOf(GOOD_LIMITS, 'Europe/Lisbon', 'briefing_times_owner: ["8h30"]').join(),
    ).toContain('HH:MM');
    expect(problemsOf(GOOD_LIMITS, 'Europe/Lisbon', 'outra_coisa: 1').join()).toContain(
      'briefing_times_owner',
    );
  });

  it('janela silenciosa vazia (início = fim) é recusada: não ter silêncio é decisão escrita', () => {
    expect(
      problemsOf(
        GOOD_LIMITS.replace('{ from: "23:00", to: "08:00" }', '{ from: "23:00", to: "23:00" }'),
      ),
    ).toEqual([expect.stringContaining('janela vazia')]);
  });

  it('o fuso do arquivo e o TZ_OPERATOR precisam concordar (o dono tem um fuso só)', () => {
    expect(problemsOf(GOOD_LIMITS, 'America/Sao_Paulo')).toEqual([
      'autonomy.owner_timezone (Europe/Lisbon) diverge de TZ_OPERATOR (America/Sao_Paulo): o dono tem um fuso só',
    ]);
  });
});
