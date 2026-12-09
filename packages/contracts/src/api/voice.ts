/**
 * A voz do Jarvis (M4; ADR-040; RECONCILIATION G-86 a G-89; INV-026). A chamada nasce no servidor, para o dono autenticado: o
 * navegador só recebe o endereço para entrar (`joinUrl`) e nunca a chave da Ultravox. As ferramentas que o modelo da Ultravox
 * chama (`POST /voice/tools/:name`) têm entrada estrita e devolvem um texto curto para ele falar. Entre a ferramenta e o dono há
 * uma prova de fala que NÃO passa pelo modelo: o `decide` só vale depois de o Jarvis do dono relatar ter ouvido a frase.
 */
import { z } from 'zod';
import { IsoDateTime, MicroUsd, Uuid } from '../primitives';

// --- Sessão (rotas do Jarvis: cookie, CSRF e Idempotency-Key) ----------------------------------------------------

/**
 * O que abriu a chamada (M12; ADR-054 ponto 3). Sem `wake`, foi o botão. Com `wake`, foi a palavra de ativação detectada LOCALMENTE no
 * computador do dono: o servidor grava `voice.wake` no Ledger (o modelo e a pontuação, nunca áudio) e manda a Ultravox encerrar a
 * chamada por silêncio (`voice.idle_close_seconds`). O teto, o prompt e as ferramentas continuam decisões do servidor.
 */
export const WAKE_MODEL_MAX = 60;
export const VoiceWake = z.strictObject({
  /** O modelo que detectou (`hey_jarvis_v0.1`, ou `fake` no transporte falso). */
  model: z.string().trim().min(1).max(WAKE_MODEL_MAX),
  /** A pontuação do detector, de 0 a 1. */
  score: z.number().min(0).max(1),
});
export type VoiceWake = z.infer<typeof VoiceWake>;

export const VoiceSessionRequest = z.strictObject({ wake: VoiceWake.optional() });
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
  /**
   * `true`: a fala traz conteúdo citado de fora (aspas, link, "a página diz…"; INV-004, ADR-054 ponto 4): nesta vez as ferramentas
   * de proposta ficam desligadas, e a tela avisa. A próxima fala sem citação religa.
   */
  untrusted: z.boolean(),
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
  // M12 (ADR-054 ponto 4): só leitura ou proposta via E3; nenhuma chama executor.
  'submit_product',
  'report_failure',
  'request_creatives',
  'request_ad_plan',
  'department_metrics',
  'undo_last',
  // ADR-072 pontos 1 e 2: o Jarvis VÊ a loja (catálogo espelhado e o Painel). Só leitura.
  'store_catalog',
  'store_numbers',
] as const;
export const VoiceToolName = z.enum(VOICE_TOOL_NAMES);
export type VoiceToolName = z.infer<typeof VoiceToolName>;

/** As ferramentas de LEITURA: valem mesmo numa fala com conteúdo citado de fora (INV-004). */
export const VOICE_READ_TOOL_NAMES = [
  'get_status',
  'list_pending_decisions',
  'explain',
  'department_metrics',
  'store_catalog',
  'store_numbers',
] as const satisfies readonly VoiceToolName[];
/**
 * As ferramentas que PROPÕEM ou PEDEM algo (via E3, nunca executor): numa fala com conteúdo citado de fora elas ficam desligadas nessa
 * vez. `engage_killswitch` fica de fora dos dois grupos de propósito: parar é sempre seguro (INV-015) e vale sempre.
 */
export const VOICE_PROPOSAL_TOOL_NAMES = [
  'decide',
  'submit_product',
  'report_failure',
  'request_creatives',
  'request_ad_plan',
  'undo_last',
] as const satisfies readonly VoiceToolName[];

/** As ferramentas de CLIENTE: o navegador do dono as executa (`registerToolImplementation`); não há rota no servidor. */
export const VOICE_CLIENT_TOOL_NAMES = ['show_card', 'show_department'] as const;
export const VoiceClientToolName = z.enum(VOICE_CLIENT_TOOL_NAMES);
export type VoiceClientToolName = z.infer<typeof VoiceClientToolName>;
