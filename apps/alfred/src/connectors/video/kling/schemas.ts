/**
 * As formas que o Alfred lê das respostas da API da Kling (INV-007: o que se fixa numa API sem versão no endereço é a FORMA). Escritas a
 * partir da documentação pública e de fontes secundárias; a primeira conferência contra a Kling de verdade é um portão do dono (P3).
 * Cada schema é `looseObject` (a Kling manda mais campos do que se usa) e estrito no que se usa: resposta fora disto não é adivinhada, é
 * `bad_response`, e o X5 trata o envio como de desfecho desconhecido (G-113).
 */
import { z } from 'zod';

/** O envelope: `code` 0 é sucesso; qualquer outro número é erro da própria API (mesmo com HTTP 200). */
const Envelope = z.looseObject({
  code: z.number().int(),
  message: z.string().max(500).optional(),
  request_id: z.string().max(200).optional(),
});

export const CreateResponse = Envelope.extend({
  data: z
    .looseObject({
      task_id: z.string().min(1).max(200),
      task_status: z.string().max(40).optional(),
    })
    .nullish(),
});
export type CreateResponse = z.infer<typeof CreateResponse>;

/** `succeed` na API original; `succeeded` aparece em outras versões da documentação: as duas valem. */
export const KLING_STATUSES = [
  'submitted',
  'processing',
  'succeed',
  'succeeded',
  'failed',
] as const;

export const QueryResponse = Envelope.extend({
  data: z
    .looseObject({
      task_id: z.string().min(1).max(200),
      task_status: z.enum(KLING_STATUSES),
      task_status_msg: z.string().max(500).optional(),
      task_info: z.looseObject({ external_task_id: z.string().max(200).optional() }).optional(),
      task_result: z
        .looseObject({
          videos: z
            .array(
              z.looseObject({
                id: z.string().max(200).optional(),
                url: z.string().min(1).max(2_000),
                duration: z.union([z.string().max(20), z.number()]).optional(),
              }),
            )
            .max(5),
        })
        .optional(),
    })
    .nullish(),
});
export type QueryResponse = z.infer<typeof QueryResponse>;

/** O que o Alfred manda: conferido antes de sair (uma função pura monta o corpo, este schema o fixa). */
export const Text2VideoRequest = z.strictObject({
  model_name: z.string().min(1).max(60),
  prompt: z.string().min(1).max(2_500),
  negative_prompt: z.string().max(2_500).optional(),
  mode: z.enum(['std', 'pro']),
  duration: z.string().regex(/^\d{1,3}$/),
  aspect_ratio: z.literal('9:16'),
  external_task_id: z.string().min(1).max(64),
});
export type Text2VideoRequest = z.infer<typeof Text2VideoRequest>;

export const Image2VideoRequest = z.strictObject({
  model_name: z.string().min(1).max(60),
  image: z.url().max(2_000),
  prompt: z.string().min(1).max(2_500),
  negative_prompt: z.string().max(2_500).optional(),
  mode: z.enum(['std', 'pro']),
  duration: z.string().regex(/^\d{1,3}$/),
  external_task_id: z.string().min(1).max(64),
});
export type Image2VideoRequest = z.infer<typeof Image2VideoRequest>;
