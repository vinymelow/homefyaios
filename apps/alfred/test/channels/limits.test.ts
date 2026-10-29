/**
 * Os números dos canais (`knowledge/ops/limits.yaml` e `knowledge/ops/channels.yaml`; ADR-039 pontos 6 e 9; G-79, G-93; D-12, T-411):
 * cota, silêncio, briefings e janelas dos cartões. Arquivo errado derruba o boot com a lista completa; o fuso do dono tem uma fonte
 * só em tempo de execução.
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
card_windows_owner: ["20:00", "18:30", "20:00"]
voice:
  idle_close_seconds: 30
  wake_word_enabled: false
approval:
  passkey_above_usd: 100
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

/** O bloco do M12 (voz e aprovação), para os casos que só olham os horários. */
const M12_BLOCK = `
voice:
  idle_close_seconds: 30
  wake_word_enabled: false
approval:
  passkey_above_usd: 100
`;

const problemsOf = (
  limits: string,
  tz = 'Europe/Lisbon',
  channels: string = GOOD_CHANNELS,
): string[] => {
  try {
    loadChannelLimits(
      tz,
      filesOf(limits, channels.includes('voice:') ? channels : `${channels}${M12_BLOCK}`),
    );
  } catch (error) {
    if (error instanceof ChannelLimitsError) return error.problems;
    throw error;
  }
  return [];
};

describe('o arquivo do repositório', () => {
  it('os arquivos do repositório valem como estão: 5 cartões por dia, silêncio de 23:00 a 08:00, briefings às 08:30 e 20:00 e cartões a partir das 18:30 e às 20:00 em Lisboa (D-12)', () => {
    expect(loadChannelLimits('Europe/Lisbon')).toEqual({
      ownerTimeZone: 'Europe/Lisbon',
      cardsPerDayMax: 5,
      quietHours: { from: '23:00', to: '08:00' },
      briefingTimes: ['08:30', '20:00'],
      cardWindows: ['18:30', '20:00'],
      aiDailyCapCents: 4000,
      voiceIdleCloseSeconds: 30,
      voiceWakeWordDefault: false,
      passkeyAboveCents: 10_000,
    });
  });

  it('M12 (ADR-054): a voz e a regra única de aprovação vêm do arquivo, nunca do código; faixas e tipos são conferidos', () => {
    const channels = (voice: string, approval: string) => `
briefing_times_owner: ["08:30", "20:00"]
card_windows_owner: ["18:30", "20:00"]
voice:
${voice}
approval:
${approval}
`;
    const ok = loadChannelLimits(
      'Europe/Lisbon',
      filesOf(
        GOOD_LIMITS,
        channels('  idle_close_seconds: 45\n  wake_word_enabled: true', '  passkey_above_usd: 250'),
      ),
    );
    expect(ok).toMatchObject({
      voiceIdleCloseSeconds: 45,
      voiceWakeWordDefault: true,
      passkeyAboveCents: 25_000,
    });
    // Zero: toda aprovação pede passkey (o dono pode querer isso); negativo e fração não.
    expect(
      loadChannelLimits(
        'Europe/Lisbon',
        filesOf(
          GOOD_LIMITS,
          channels('  idle_close_seconds: 5\n  wake_word_enabled: false', '  passkey_above_usd: 0'),
        ),
      ).passkeyAboveCents,
    ).toBe(0);
    for (const [voice, approval, field] of [
      [
        '  idle_close_seconds: 4\n  wake_word_enabled: false',
        '  passkey_above_usd: 100',
        'idle_close_seconds',
      ],
      [
        '  idle_close_seconds: 601\n  wake_word_enabled: false',
        '  passkey_above_usd: 100',
        'idle_close_seconds',
      ],
      [
        '  idle_close_seconds: 30\n  wake_word_enabled: "sim"',
        '  passkey_above_usd: 100',
        'wake_word_enabled',
      ],
      [
        '  idle_close_seconds: 30\n  wake_word_enabled: false',
        '  passkey_above_usd: -1',
        'passkey_above_usd',
      ],
      [
        '  idle_close_seconds: 30\n  wake_word_enabled: false',
        '  passkey_above_usd: 99.5',
        'passkey_above_usd',
      ],
      ['  idle_close_seconds: 30', '  passkey_above_usd: 100', 'wake_word_enabled'],
    ] as const) {
      const problems = problemsOf(GOOD_LIMITS, 'Europe/Lisbon', channels(voice, approval));
      expect(problems.join('\n'), `${voice} / ${approval}`).toContain(field);
    }
    // Sem o bloco inteiro, o boot recusa: nada fica fixo no código.
    expect(() =>
      loadChannelLimits(
        'Europe/Lisbon',
        filesOf(GOOD_LIMITS, 'briefing_times_owner: ["08:30"]\ncard_windows_owner: ["18:30"]'),
      ),
    ).toThrow(/voice|approval/);
  });

  it('o briefing da manhã só informa: nenhuma janela de cartão cai antes do meio-dia, e a manhã não é janela de cartão (D-12)', () => {
    const { briefingTimes, cardWindows } = loadChannelLimits('Europe/Lisbon');
    expect(briefingTimes).toContain('08:30');
    expect(cardWindows).not.toContain('08:30');
    for (const window of cardWindows) expect(window >= '12:00', window).toBe(true);
  });

  it('o resultado é imutável', () => {
    const limits = loadChannelLimits('Europe/Lisbon');
    expect(Object.isFrozen(limits)).toBe(true);
    expect(Object.isFrozen(limits.briefingTimes)).toBe(true);
    expect(Object.isFrozen(limits.cardWindows)).toBe(true);
    expect(Object.isFrozen(limits.quietHours)).toBe(true);
  });
});

describe('leitura', () => {
  it('os horários saem em ordem e sem repetição, e os briefings e as janelas dos cartões são listas diferentes', () => {
    const limits = loadChannelLimits('Europe/Lisbon', filesOf(GOOD_LIMITS));
    expect(limits.briefingTimes).toEqual(['08:30', '20:00']);
    expect(limits.cardWindows).toEqual(['18:30', '20:00']);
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
    expect(problems.join('\n')).toContain('card_windows_owner');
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

  it('as janelas dos cartões são obrigatórias e válidas: sem elas nenhum cartão sairia (D-12)', () => {
    const briefing = 'briefing_times_owner: ["08:30", "20:00"]';
    expect(problemsOf(GOOD_LIMITS, 'Europe/Lisbon', briefing).join()).toContain(
      'card_windows_owner',
    );
    expect(
      problemsOf(GOOD_LIMITS, 'Europe/Lisbon', `${briefing}\ncard_windows_owner: []`).join(),
    ).toContain('card_windows_owner');
    expect(
      problemsOf(GOOD_LIMITS, 'Europe/Lisbon', `${briefing}\ncard_windows_owner: ["6h"]`).join(),
    ).toContain('HH:MM');
  });

  it('uma janela de cartão dentro do horário silencioso é recusada na hora, dizendo qual (o cartão nunca sairia nela)', () => {
    const briefing = 'briefing_times_owner: ["08:30", "20:00"]';
    const problems = problemsOf(
      GOOD_LIMITS,
      'Europe/Lisbon',
      `${briefing}\ncard_windows_owner: ["18:30", "23:30", "07:00"]`,
    );
    expect(problems).toEqual([
      expect.stringContaining('23:30 cai dentro do horário silencioso (23:00 a 08:00)'),
      expect.stringContaining('07:00 cai dentro do horário silencioso (23:00 a 08:00)'),
    ]);
    // O limite: o silêncio começa às 23:00 (dentro) e termina às 08:00 (fora).
    expect(
      problemsOf(GOOD_LIMITS, 'Europe/Lisbon', `${briefing}\ncard_windows_owner: ["23:00"]`),
    ).toEqual([expect.stringContaining('23:00 cai dentro')]);
    expect(
      problemsOf(GOOD_LIMITS, 'Europe/Lisbon', `${briefing}\ncard_windows_owner: ["08:00"]`),
    ).toEqual([]);
  });

  it('o silêncio que não cruza a meia-noite também vale (13:00 a 15:00: a janela das 14:00 é recusada)', () => {
    const limits = GOOD_LIMITS.replace(
      '{ from: "23:00", to: "08:00" }',
      '{ from: "13:00", to: "15:00" }',
    );
    const channels = `briefing_times_owner: ["08:30"]\ncard_windows_owner: ["14:00", "18:30"]`;
    expect(problemsOf(limits, 'Europe/Lisbon', channels)).toEqual([
      expect.stringContaining('14:00 cai dentro do horário silencioso (13:00 a 15:00)'),
    ]);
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
