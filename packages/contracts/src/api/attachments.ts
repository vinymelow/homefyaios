/**
 * Texto digitado e anexos na conversa do Jarvis (ADR-067; INV-001, INV-004, INV-026). O que o dono digita entra na chamada pelo mesmo
 * caminho da fala, mas NUNCA vale como prova de fala; o que ele cola de fora é dado. Os anexos têm formatos fechados, conferidos pela
 * assinatura do arquivo (não pelo nome nem pelo tipo declarado), e ficam guardados só-acréscimo, sem nome, com um evento no Ledger.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from '../primitives';

// --- Texto digitado ---------------------------------------------------------------------------------------------------

export const VOICE_TYPED_MAX = 4000;

/** Antes de entrar na chamada, a tela declara o texto ao servidor, que decide se ele é do dono ou conteúdo colado de fora. */
export const VoiceTypedRequest = z.strictObject({
  text: z.string().trim().min(1).max(VOICE_TYPED_MAX),
});
export type VoiceTypedRequest = z.infer<typeof VoiceTypedRequest>;

export const VoiceTypedResponse = z.strictObject({
  /** `true`: o texto é conteúdo de fora (várias linhas, longo, citação): nesta vez as ferramentas de proposta ficam desligadas. */
  untrusted: z.boolean(),
});
export type VoiceTypedResponse = z.infer<typeof VoiceTypedResponse>;

// --- Anexos -------------------------------------------------------------------------------------------------------------

export const ATTACHMENT_KINDS = ['image', 'video'] as const;
export const AttachmentKind = z.enum(ATTACHMENT_KINDS);
export type AttachmentKind = z.infer<typeof AttachmentKind>;

/** Os únicos tipos aceitos, e de que tipo de anexo cada um é. SVG, HEIC, AVI e MKV ficam de fora de propósito (ADR-067 ponto 4). */
export const ATTACHMENT_MIME_KIND = {
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
} as const satisfies Record<string, AttachmentKind>;
export type AttachmentMime = keyof typeof ATTACHMENT_MIME_KIND;
export const ATTACHMENT_MIMES = Object.keys(ATTACHMENT_MIME_KIND) as [
  AttachmentMime,
  ...AttachmentMime[],
];
export const AttachmentMimeSchema = z.enum(ATTACHMENT_MIMES);

/** O que o `<input type="file" accept>` oferece: o iPhone só converte a foto HEIC para JPEG quando a lista não pede HEIC. */
export const ATTACHMENT_ACCEPT = ATTACHMENT_MIMES.join(',');

/** Os limites de reserva; o servidor os lê da configuração e os devolve na listagem (a tela usa os dele). */
export const ATTACHMENT_DEFAULT_LIMITS = {
  imageBytes: 10 * 1024 * 1024,
  videoBytes: 64 * 1024 * 1024,
  totalBytes: 2 * 1024 * 1024 * 1024,
} as const;

export const AttachmentSummary = z.strictObject({
  id: Uuid,
  kind: AttachmentKind,
  mime: AttachmentMimeSchema,
  bytes: z.number().int().min(1),
  /** O hash do conteúdo: o mesmo arquivo enviado duas vezes é um anexo só. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: IsoDateTime,
  /** A conversa em que foi enviado (`null`: enviado fora de uma conversa). */
  callId: Uuid.nullable(),
});
export type AttachmentSummary = z.infer<typeof AttachmentSummary>;

export const AttachmentLimits = z.strictObject({
  imageBytes: z.number().int().min(1),
  videoBytes: z.number().int().min(1),
  totalBytes: z.number().int().min(1),
  usedBytes: z.number().int().min(0),
});
export type AttachmentLimits = z.infer<typeof AttachmentLimits>;

export const AttachmentListResponse = z.strictObject({
  items: z.array(AttachmentSummary).max(100),
  limits: AttachmentLimits,
});
export type AttachmentListResponse = z.infer<typeof AttachmentListResponse>;

export const AttachmentUploadResponse = z.strictObject({
  attachment: AttachmentSummary,
  /** `true`: o mesmo conteúdo já estava guardado; nada foi gravado de novo. */
  duplicate: z.boolean(),
});
export type AttachmentUploadResponse = z.infer<typeof AttachmentUploadResponse>;
