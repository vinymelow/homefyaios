/**
 * A voz do Jarvis (M4; ADR-040; RECONCILIATION G-86 a G-89; INV-026). A chamada nasce no servidor, para o dono autenticado: o
 * navegador só recebe o endereço para entrar (`joinUrl`) e nunca a chave da Ultravox. As ferramentas que o modelo da Ultravox
 * chama (`POST /voice/tools/:name`) têm entrada estrita e devolvem um texto curto para ele falar. Entre a ferramenta e o dono há
 * uma prova de fala que NÃO passa pelo modelo: o `decide` só vale depois de o Jarvis do dono relatar ter ouvido a frase.
 */
import { z } from 'zod';
import { IsoDateTime, MicroUsd, Uuid } from '../primitives';
import { APPROVAL_DECISIONS } from './approvals';

// --- Sessão (rotas do Jarvis: cookie, CSRF e Idempotency-Key) ----------------------------------------------------

/** Sem campos hoje; o corpo é sempre `{}` (o teto, o prompt e as ferramentas são decisões do servidor). */
export const VoiceSessionRequest = z.strictObject({});
export type VoiceSessionRequest = z.infer<typeof VoiceSessionRequest>;

export const VOICE_MODES = ['real', 'fake'] as const;
export const VoiceMode = z.enum(VOICE_MODES);
export type VoiceMode = z.infer<typeof VoiceMode>;

export const VoiceSessionResponse = z.strictObject({
  callId: Uuid,
  /** Por onde o navegador entra na chamada (`wss://…` da Ultravox). No modo falso, `fake:<id>`: só o transporte falso o aceita. */
  joinUrl: z.string().min(1).max(2000),
  expiresAt: IsoDateTime,
  mode: VoiceMode,
});
export type VoiceSessionResponse = z.infer<typeof VoiceSessionResponse>;

/** A fala final do dono que o Jarvis relata (`POST /api/voice/session/:callId/heard`). Não é guardada: só o resultado. */
export const VOICE_UTTERANCE_MAX = 500;
export const VoiceHeardRequest = z.strictObject({
  utterance: z.string().trim().min(1).max(VOICE_UTTERANCE_MAX),
});
export type VoiceHeardRequest = z.infer<typeof VoiceHeardRequest>;

export const VoiceHeardResponse = z.strictObject({
  /** `true`: a fala era a frase de uma confirmação pendente desta chamada, e ela ficou marcada como ouvida. */
  matched: z.boolean(),
});
export type VoiceHeardResponse = z.infer<typeof VoiceHeardResponse>;

export const VOICE_ENDED_BY = ['client', 'expired'] as const;
export const VoiceEndResponse = z.strictObject({
  callId: Uuid,
  seconds: z.number().int().min(0),
  /** O custo ESTIMADO (segundos × `VOICE_COST_PER_MINUTE_MICROS`); a fatura da Ultravox é a verdade. */
  costUsdMicros: MicroUsd,
  endedBy: z.enum(VOICE_ENDED_BY),
  /** `true`: a chamada já estava encerrada, e esta resposta repete o que foi gravado. */
  alreadyEnded: z.boolean(),
});
export type VoiceEndResponse = z.infer<typeof VoiceEndResponse>;

// --- Ferramentas do modelo (rota pública `/voice/tools/:name`, com o token da chamada) -------------------------------

export const VOICE_TOOL_NAMES = [
  'get_status',
  'list_pending_decisions',
  'explain',
  'decide',
  'engage_killswitch',
] as const;
export const VoiceToolName = z.enum(VOICE_TOOL_NAMES);
export type VoiceToolName = z.infer<typeof VoiceToolName>;

/** O cartão que o modelo cita. Modelos às vezes mandam o número como texto ("214"): aceita, mas só dígitos. */
const CardCode = z.union([
  z.number().int().positive().max(2_000_000_000),
  z
    .string()
    .regex(/^[0-9]{1,10}$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(2_000_000_000)),
]);

const Level = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal('1').transform(() => 1 as const),
  z.literal('2').transform(() => 2 as const),
  z.literal('3').transform(() => 3 as const),
]);

/** A entrada de cada ferramenta: estrita (campo a mais é erro; o modelo recebe o motivo e tenta de novo). */
export const VoiceToolInputs = {
  get_status: z.strictObject({}),
  list_pending_decisions: z.strictObject({}),
  explain: z.strictObject({ code: CardCode }),
  decide: z.strictObject({ code: CardCode, decision: z.enum(APPROVAL_DECISIONS) }),
  /** Subir é sempre seguro; descer não existe como ferramenta de voz (INV-015). */
  engage_killswitch: z.strictObject({
    level: Level,
    reason: z.string().trim().min(1).max(200).optional(),
  }),
} as const satisfies Record<VoiceToolName, z.ZodType>;

/** A resposta de toda ferramenta: um texto curto, em português, para o modelo falar. */
export const VoiceToolResult = z.strictObject({ result: z.string().min(1).max(1500) });
export type VoiceToolResult = z.infer<typeof VoiceToolResult>;
