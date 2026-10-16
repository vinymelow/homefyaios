/**
 * Os tetos que o dono define (`PUT /api/limits/:key`, IMPLEMENTATION.md §11.2). A tabela `limits` sai vazia das migrações e nenhum
 * teto nasce com valor inventado (INV-011, P-08): sem teto, a ação que gasta não acontece. Esta é a lista FECHADA das chaves que o
 * Alfred já sabe usar; uma chave fora dela é recusada (400), porque um limite que ninguém lê dá a falsa sensação de proteção.
 * Cada marco acrescenta as suas (os tetos de anúncios entram com o M6).
 */
import { z } from 'zod';
import { IsoDateTime } from '../primitives';

export interface LimitDefinition {
  /** O nome que o dono lê no Jarvis. */
  label: string;
  /** Em que se mede (`minutos por dia`). */
  unit: string;
  /** Limites do valor aceito (inclusive). Zero é aceito: é o jeito de desligar o que gasta. */
  min: number;
  max: number;
  /** `true`: só inteiros (minutos, centavos, contagens). */
  integer: boolean;
}

export const LIMIT_DEFINITIONS = {
  /** M4 (ADR-040, G-88): sem este teto não há conversa de voz; com o dia gasto, não há mais conversa até amanhã. */
  'voice.daily_minutes_cap': {
    label: 'Teto diário de voz',
    unit: 'minutos por dia',
    min: 0,
    max: 600,
    integer: true,
  },
  /**
   * M5 (ADR-041, ponto 3; G-115): os três tetos de IA e vídeo. Definir os três é o ato de autorizar o gasto com vídeo; sem qualquer
   * um deles nenhum vídeo é gerado (`when_undefined: deny`, INV-011). Zero é aceito: desliga a geração.
   */
  'ai.video_max_cents': {
    label: 'Teto por vídeo',
    unit: 'centavos de dólar por vídeo',
    min: 0,
    max: 10_000,
    integer: true,
  },
  'ai.daily_cap_cents': {
    label: 'Teto diário de IA e vídeo',
    unit: 'centavos de dólar por dia',
    min: 0,
    max: 1_000_000,
    integer: true,
  },
  'ai.cost_per_product_cap_micros': {
    label: 'Teto de IA e vídeo por produto',
    unit: 'micro-dólares por produto',
    min: 0,
    max: 10_000_000_000,
    integer: true,
  },
} as const satisfies Record<string, LimitDefinition>;

export type LimitKey = keyof typeof LIMIT_DEFINITIONS;
export const LIMIT_KEYS = Object.keys(LIMIT_DEFINITIONS) as LimitKey[];
export const isLimitKey = (key: string): key is LimitKey => Object.hasOwn(LIMIT_DEFINITIONS, key);

/** O motivo é opcional; quando vem, entra no Ledger (`limit.changed`). */
export const LimitSetRequest = z.strictObject({
  value: z.number(),
  reason: z.string().trim().min(1).max(500).optional(),
});
export type LimitSetRequest = z.infer<typeof LimitSetRequest>;

export const LimitSetResponse = z.strictObject({
  key: z.string(),
  value: z.number(),
  /** O valor de antes; `null` se este teto nunca tinha sido definido. */
  previous: z.number().nullable(),
  /** `false`: o valor pedido já era o atual, e nada foi gravado. */
  changed: z.boolean(),
  updatedAt: IsoDateTime,
});
export type LimitSetResponse = z.infer<typeof LimitSetResponse>;
