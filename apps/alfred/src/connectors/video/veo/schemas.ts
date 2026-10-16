/**
 * As formas que o Alfred lê e manda na API do Veo (Gemini API, `generativelanguage.googleapis.com`; INV-007). Escritas a partir da
 * documentação pública e de fontes secundárias; a primeira conferência contra o Google de verdade é um portão do dono (P3). Os schemas de
 * resposta são `looseObject` e estritos no que se usa; resposta fora do contrato é `bad_response`, nunca um palpite.
 */
import { z } from 'zod';

/** O nome da operação entra num caminho de URL: formato fechado, nada de `..` nem de barra a mais. */
export const OPERATION_NAME = /^models\/[a-z0-9][a-z0-9.-]*\/operations\/[A-Za-z0-9_-]{1,200}$/;

export const PredictResponse = z.looseObject({ name: z.string().regex(OPERATION_NAME) });

const GoogleError = z.looseObject({
  code: z.number().int().optional(),
  message: z.string().max(1_000).optional(),
  status: z.string().max(60).optional(),
});

export const OperationResponse = z.looseObject({
  name: z.string().regex(OPERATION_NAME),
  done: z.boolean().optional(),
  error: GoogleError.optional(),
  response: z
    .looseObject({
      generateVideoResponse: z
        .looseObject({
          generatedSamples: z
            .array(z.looseObject({ video: z.looseObject({ uri: z.string().min(1).max(2_000) }) }))
            .max(4)
            .optional(),
          raiMediaFilteredCount: z.number().int().min(0).optional(),
        })
        .optional(),
    })
    .optional(),
});
export type OperationResponse = z.infer<typeof OperationResponse>;

export const PredictRequest = z.strictObject({
  instances: z.array(z.strictObject({ prompt: z.string().min(1).max(4_000) })).length(1),
  parameters: z.strictObject({
    aspectRatio: z.literal('9:16'),
    /** NÚMERO, não texto: o Veo recusa a duração como string (400). */
    durationSeconds: z.number().int().min(1).max(60),
    resolution: z.enum(['720p', '1080p']),
    negativePrompt: z.string().max(2_000).optional(),
  }),
});
export type PredictRequest = z.infer<typeof PredictRequest>;
