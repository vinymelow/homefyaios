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
] as const;
export const VoiceToolName = z.enum(VOICE_TOOL_NAMES);
export type VoiceToolName = z.infer<typeof VoiceToolName>;

/** As ferramentas de LEITURA: valem mesmo numa fala com conteúdo citado de fora (INV-004). */
export const VOICE_READ_TOOL_NAMES = [
  'get_status',
  'list_pending_decisions',
  'explain',
  'department_metrics',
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

/**
 * Os sete departamentos (ADR-054 ponto 2), como a voz os nomeia. ESPELHO do `DepartmentId` de `api/departments.ts` (T-1202, construído em
 * paralelo): o teste de contrato confere que as duas listas são iguais quando as duas existem. A voz só precisa dos ids para `show_department`
 * e `department_metrics`.
 */
export const VOICE_DEPARTMENT_IDS = [
  'research',
  'generate_1',
  'page_builder',
  'generate_2',
  'ads_test',
  'ads_scale',
  'retention',
] as const;
export const VoiceDepartmentId = z.enum(VOICE_DEPARTMENT_IDS);
export type VoiceDepartmentId = z.infer<typeof VoiceDepartmentId>;

/**
 * O que a voz LÊ de um departamento (`department_metrics`): a forma que `GET /api/departments/:id` (T-1202) devolve, reduzida ao que se fala.
 * Esperado da rota: `{ id, name, metrics: [{ label, value, comparison }], openCards }`, com `value: null` para "sem dados" (INV-011), nunca
 * zero inventado. Um objeto maior passa (não é estrito) para a rota crescer sem quebrar a voz.
 */
export const VoiceDepartmentMetric = z.object({
  /** O nome do número, como o dono o lê ("Candidatos esta semana"). */
  label: z.string().min(1).max(80),
  /** O valor já formatado para o dono ("12", "US$ 1.200"); `null`: sem dados. */
  value: z.string().min(1).max(60).nullable(),
  /** A comparação, já formatada ("+3 vs semana passada"); `null`: sem comparação. */
  comparison: z.string().min(1).max(80).nullable().optional(),
});
export const VoiceDepartmentView = z.object({
  id: VoiceDepartmentId,
  name: z.string().min(1).max(80),
  metrics: z.array(VoiceDepartmentMetric).max(6),
  /** Quantos cartões esperam o dono neste departamento. */
  openCards: z.number().int().min(0),
});
export type VoiceDepartmentView = z.infer<typeof VoiceDepartmentView>;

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

/** O produto que o dono nomeia: o id, ou um pedaço do título (o servidor exige que case com UM produto só; senão pergunta). */
const ProductRef = z.string().trim().min(2).max(120);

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
  /** `PRODUTO <link> <notas>` falado: o link é `http(s)` e as notas são DADO (INV-004), como no WhatsApp (G-91). */
  submit_product: z.strictObject({
    url: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .refine((u) => /^https?:\/\//i.test(u), 'o link precisa começar com http:// ou https://'),
    notes: z.string().trim().max(2000).optional(),
  }),
  /** `FALHA <cartão> <texto>` falado (ADR-049 §1): a queixa do dono sobre a entrega por trás do cartão; o texto é dele. */
  report_failure: z.strictObject({
    code: CardCode,
    text: z.string().trim().min(3).max(2000),
  }),
  /** Pede a rodada de criativos de um produto (`POST /api/products/:id/creatives`): o produto pelo nome ou pelo id; a nota é DADO. */
  request_creatives: z.strictObject({
    product: ProductRef,
    note: z.string().trim().min(1).max(500).optional(),
  }),
  /** Pede o plano de teste de anúncios (`POST /api/products/:id/ads/plan`); nada é criado na Meta por este pedido. */
  request_ad_plan: z.strictObject({
    product: ProductRef,
    note: z.string().trim().min(1).max(500).optional(),
  }),
  department_metrics: z.strictObject({ department: VoiceDepartmentId }),
  /** Desfaz a última ação do dono que tenha reversão registrada; em duas fases com prova de fala, como o `decide`. */
  undo_last: z.strictObject({}),
} as const satisfies Record<VoiceToolName, z.ZodType>;

/** A entrada das ferramentas de CLIENTE (o navegador as valida antes de agir). */
export const VoiceClientToolInputs = {
  show_card: z.strictObject({ code: CardCode }),
  show_department: z.strictObject({ department: VoiceDepartmentId }),
} as const satisfies Record<VoiceClientToolName, z.ZodType>;

/** A resposta de toda ferramenta: um texto curto, em português, para o modelo falar. */
export const VoiceToolResult = z.strictObject({ result: z.string().min(1).max(1500) });
export type VoiceToolResult = z.infer<typeof VoiceToolResult>;
