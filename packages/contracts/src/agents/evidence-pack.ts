/**
 * `EvidencePack`: a saída do A2, Pesquisador de Mercado. Padrões, nunca cópia: nenhuma frase de concorrente ou de cliente
 * passa de 15 palavras (caso obrigatório da avaliação do A2), e isso é imposto aqui, não só pedido no prompt.
 */
import { z } from 'zod';
import { IsoDateTime, NonNegativeCents } from '../primitives';
import { ShortExtract } from './common';

const strict = z.strictObject;

export const Competitor = strict({
  url: z.string().max(2000),
  name: z.string().max(200),
  price_cents: NonNegativeCents.nullable(),
  bundle: z.string().max(200).nullable(),
  guarantee: z.string().max(200).nullable(),
  shipping_promise: z.string().max(200).nullable(),
  reviews: z.number().int().min(0).nullable(),
  rating: z.number().min(0).max(5).nullable(),
  page_structure: z.array(z.string().max(120)).max(40),
  fetched_at: IsoDateTime,
});

export const AdObservation = strict({
  source: z.string().max(80),
  url: z.string().max(2000),
  days_running: z.number().int().min(0),
  format: z.string().max(60),
  hook_type: z.string().max(80),
  angle: z.string().max(80),
  awareness: z.string().max(40),
  offer: ShortExtract,
});

export const EvidencePack = strict({
  queries: z.array(z.string().max(300)).max(40),
  competitors: z.array(Competitor).max(20),
  ads: z.array(AdObservation).max(40),
  customer_language: z
    .array(
      strict({
        phrase: ShortExtract,
        type: z.enum(['problem', 'result', 'complaint']),
        source: z.string().max(200),
      }),
    )
    .max(60),
  objections: z
    .array(
      strict({
        theme: z.string().min(1).max(120),
        count: z.number().int().min(0),
        examples: z.array(ShortExtract).max(10),
      }),
    )
    .max(20),
  price_band: strict({
    low_cents: NonNegativeCents,
    median_cents: NonNegativeCents,
    high_cents: NonNegativeCents,
  }).nullable(),
  dominant_angles: z.array(z.string().max(80)).max(20),
  angle_gaps: z.array(z.string().max(160)).max(20),
  summary: z.string().max(1500),
});
export type EvidencePack = z.infer<typeof EvidencePack>;
