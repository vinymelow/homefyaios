/**
 * Os números dos canais com o dono (ADR-039 pontos 6 e 9; RECONCILIATION G-79, G-93; D-12, T-411): a cota de cartões por dia, o
 * horário silencioso e o teto de custo de IA vêm de `knowledge/ops/limits.yaml`; os briefings e as janelas dos cartões, de
 * `knowledge/ops/channels.yaml` (um arquivo que nenhum agente cita: mexer em `limits.yaml` obriga a reavaliar os agentes que o citam,
 * G-31). Os briefings e as janelas dos cartões são listas DIFERENTES: o da manhã só informa (D-12), e o cartão que pede decisão
 * só vai nas janelas dos cartões. Parâmetro vive em
 * configuração, nunca fixo no código; arquivo inválido derruba o boot com a lista completa (como a política): um horário
 * silencioso errado acordaria o dono de madrugada.
 *
 * O fuso do dono tem UMA fonte em tempo de execução: `TZ_OPERATOR` (INV-010, conversão só na borda). O arquivo também o declara
 * (`autonomy.owner_timezone`, para os agentes do modo manual), e os dois precisam concordar: se divergirem, o boot recusa em vez de
 * escolher um em silêncio.
 */
import { readFileSync } from 'node:fs';
import { parseHm } from '@homefy/core';
import { parse } from 'yaml';
import { z } from 'zod';
import { knowledgePath } from '../lib/resources';

/** O horário `hm` cai na janela `from` a `to` do relógio do dono (que pode cruzar a meia-noite; `from` vale, `to` não)? */
function isInsideHm(hm: string, from: string, to: string): boolean {
  const at = parseHm(hm);
  const start = parseHm(from);
  const end = parseHm(to);
  if (start === end) return false; // janela vazia: o carregador já a recusa por outro motivo
  return start < end ? at >= start && at < end : at >= start || at < end;
}

export class ChannelLimitsError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`limites dos canais inválidos:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ChannelLimitsError';
    this.problems = problems;
  }
}

const Hm = z.string().refine((value) => {
  try {
    parseHm(value);
    return true;
  } catch {
    return false;
  }
}, 'esperado HH:MM (24 h)');

const LimitsFile = z.object({
  autonomy: z.object({
    owner_timezone: z.string().min(1),
    cards_per_day_max: z.number().int().min(1).max(50),
    quiet_hours_owner: z.object({ from: Hm, to: Hm }),
  }),
  // `TODO(owner)`: o teto de custo de IA pode estar por definir; sem ele o `CUSTOS` mostra o gasto sem a comparação.
  ai_costs: z.object({ daily_cap_cents: z.number().int().min(0).optional() }).optional(),
});

const ChannelsFile = z.object({
  briefing_times_owner: z.array(Hm).min(1).max(6),
  card_windows_owner: z.array(Hm).min(1).max(6),
});

export interface ChannelLimits {
  ownerTimeZone: string;
  /** Quantos cartões normais podem ir ao WhatsApp por dia do relógio do dono. */
  cardsPerDayMax: number;
  /** Só o crítico fala dentro dela (a janela pode cruzar a meia-noite). */
  quietHours: { from: string; to: string };
  /** `HH:MM` no fuso do dono, em ordem e sem repetição: os briefings (o da manhã só informa, D-12). */
  briefingTimes: readonly string[];
  /** `HH:MM` no fuso do dono, em ordem e sem repetição: as únicas janelas em que o cartão normal, que pede decisão, vai ao WhatsApp (D-12). */
  cardWindows: readonly string[];
  /** O teto diário de custo de IA e vídeo, em centavos de USD (`null`: ainda não definido pelo dono). */
  aiDailyCapCents: number | null;
}

export interface ChannelLimitsFiles {
  /** `knowledge/ops/limits.yaml`: a cota, o silêncio, o fuso e o teto de custo. */
  limits: string;
  /** `knowledge/ops/channels.yaml`: os briefings e as janelas dos cartões. */
  channels: string;
}

function readYaml<T>(file: string, schema: z.ZodType<T>, problems: string[]): T | undefined {
  let document: unknown;
  try {
    document = parse(readFileSync(file, 'utf8'));
  } catch (error) {
    problems.push(
      `${file}: não consegui ler (${error instanceof Error ? error.message.split('\n')[0] : 'erro'})`,
    );
    return undefined;
  }
  const parsed = schema.safeParse(document);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${file}: ${issue.path.join('.') || '(raiz)'}: ${issue.message}`);
    }
    return undefined;
  }
  return parsed.data;
}

export function loadChannelLimits(
  ownerTimeZone: string,
  files: ChannelLimitsFiles = {
    limits: knowledgePath('ops', 'limits.yaml'),
    channels: knowledgePath('ops', 'channels.yaml'),
  },
): ChannelLimits {
  const problems: string[] = [];
  const limits = readYaml(files.limits, LimitsFile, problems);
  const channels = readYaml(files.channels, ChannelsFile, problems);
  if (limits !== undefined) {
    if (limits.autonomy.owner_timezone !== ownerTimeZone) {
      problems.push(
        `autonomy.owner_timezone (${limits.autonomy.owner_timezone}) diverge de TZ_OPERATOR (${ownerTimeZone}): o dono tem um fuso só`,
      );
    }
    if (limits.autonomy.quiet_hours_owner.from === limits.autonomy.quiet_hours_owner.to) {
      problems.push(
        'autonomy.quiet_hours_owner: início e fim iguais (janela vazia); para não ter horário silencioso, o dono precisa dizer isso por escrito',
      );
    }
  }
  // Uma janela de cartão dentro do silêncio nunca serviria (o planejador a pularia sempre): é erro de arquivo, dito de uma vez.
  if (limits !== undefined && channels !== undefined) {
    const { from, to } = limits.autonomy.quiet_hours_owner;
    for (const window of channels.card_windows_owner) {
      if (isInsideHm(window, from, to)) {
        problems.push(
          `card_windows_owner: ${window} cai dentro do horário silencioso (${from} a ${to}); o cartão nunca sairia nessa janela`,
        );
      }
    }
  }
  if (problems.length > 0 || limits === undefined || channels === undefined) {
    throw new ChannelLimitsError(problems);
  }
  const sorted = (times: readonly string[]): string[] =>
    [...new Set(times)].sort((a, b) => parseHm(a) - parseHm(b));
  return Object.freeze({
    ownerTimeZone,
    cardsPerDayMax: limits.autonomy.cards_per_day_max,
    quietHours: Object.freeze({ ...limits.autonomy.quiet_hours_owner }),
    briefingTimes: Object.freeze(sorted(channels.briefing_times_owner)),
    cardWindows: Object.freeze(sorted(channels.card_windows_owner)),
    aiDailyCapCents: limits.ai_costs?.daily_cap_cents ?? null,
  });
}
