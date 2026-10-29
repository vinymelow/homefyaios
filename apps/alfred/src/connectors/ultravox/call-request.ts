/**
 * O corpo de `POST /api/calls` (ADR-040 pontos 2 e 3; RECONCILIATION G-88). Montado por uma função PURA e validado por um schema
 * estrito ANTES de sair (e de novo na Ultravox falsa ao chegar): o que o Alfred envia é exatamente o que está fixado aqui.
 *
 * O desenho de segurança das ferramentas: cada uma é uma ferramenta HTTP temporária (`temporaryTool`) que a Ultravox chama em
 * `POST <baseUrlPattern>`. A definição declara um REQUISITO de cabeçalho (`headerApiKey` com o nome `X-Voice-Token`) e o Alfred
 * entrega o token DESTA chamada em `authTokens`, sob o mesmo nome do requisito. A Ultravox acrescenta o cabeçalho a cada chamada de
 * ferramenta; o token morre com a conversa e não abre nenhuma outra (INV-026).
 */
import { z } from 'zod';
import { UltravoxError } from './errors';

/** O cabeçalho em que a Ultravox devolve o token da chamada a cada ferramenta. */
export const VOICE_TOKEN_HEADER = 'X-Voice-Token';
/** O nome do requisito de segurança: liga `requirements` da ferramenta ao `authTokens` da chamada. */
export const VOICE_TOKEN_REQUIREMENT = 'voiceToken';
/** 32 bytes aleatórios em base64url dão 43 caracteres; o limite superior deixa folga sem aceitar lixo. */
export const VOICE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export const MIN_CALL_SECONDS = 30;
export const MAX_CALL_SECONDS = 3600;

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const PARAMETER_NAME = /^[a-z][A-Za-z0-9_]{0,63}$/;

const Parameter = z.strictObject({
  name: z.string().regex(PARAMETER_NAME),
  location: z.literal('PARAMETER_LOCATION_BODY'),
  schema: z.record(z.string(), z.unknown()),
  required: z.boolean(),
});

const ToolCommon = {
  modelToolName: z.string().regex(TOOL_NAME),
  description: z.string().min(1).max(1000),
  dynamicParameters: z.array(Parameter).max(10).optional(),
} as const;

/** Ferramenta de CLIENTE: o navegador do dono a executa (`registerToolImplementation`); nada vai ao servidor. */
const ClientTool = z.strictObject({
  ...ToolCommon,
  client: z.strictObject({}),
});

const HttpTool = z.strictObject({
  ...ToolCommon,
  http: z.strictObject({
    baseUrlPattern: z.url(),
    httpMethod: z.literal('POST'),
  }),
  requirements: z.strictObject({
    httpSecurityOptions: z.strictObject({
      options: z
        .array(
          z.strictObject({
            requirements: z.record(
              z.string(),
              z.strictObject({ headerApiKey: z.strictObject({ name: z.string().min(1) }) }),
            ),
          }),
        )
        .length(1),
    }),
  }),
});

const SelectedHttpTool = z.strictObject({
  temporaryTool: HttpTool,
  authTokens: z.record(z.string(), z.string().regex(VOICE_TOKEN_PATTERN)),
});
const SelectedClientTool = z.strictObject({ temporaryTool: ClientTool });
const SelectedTool = z.union([SelectedHttpTool, SelectedClientTool]);

/**
 * O encerramento por silêncio (M12; ADR-054 ponto 3), como a Ultravox o lê: depois de `duration` sem fala do dono, o modelo diz `message` e
 * desliga (`END_BEHAVIOR_HANG_UP_SOFT`: espera a frase terminar). Só vai na chamada aberta pela palavra de ativação; a de botão não fecha
 * sozinha (o dono fica mudo enquanto lê). O Jarvis tem o próprio relógio como reserva: a segurança não depende da Ultravox.
 */
const InactivityMessage = z.strictObject({
  duration: z.string().regex(/^\d{1,3}s$/),
  message: z.string().min(1).max(200),
  endBehavior: z.literal('END_BEHAVIOR_HANG_UP_SOFT'),
});

export const UltravoxCallRequest = z.strictObject({
  systemPrompt: z.string().min(1).max(20_000),
  model: z.string().min(1).max(100).optional(),
  voice: z.string().min(1).max(100).optional(),
  languageHint: z.string().min(2).max(10),
  temperature: z.number().min(0).max(1),
  /** Duração máxima como a Ultravox a lê: segundos com o sufixo `s`. */
  maxDuration: z.string().regex(/^\d{2,4}s$/),
  selectedTools: z.array(SelectedTool).max(20),
  inactivityMessages: z.array(InactivityMessage).length(1).optional(),
});
export type UltravoxCallRequest = z.infer<typeof UltravoxCallRequest>;
export type UltravoxSelectedTool = z.infer<typeof SelectedTool>;
export type UltravoxHttpTool = z.infer<typeof SelectedHttpTool>;

export interface VoiceToolParameter {
  name: string;
  description: string;
  required: boolean;
  /** JSON Schema do valor (tipo, faixa, enum). A descrição entra nele. */
  schema: Record<string, unknown>;
}

export interface VoiceToolSpec {
  name: string;
  description: string;
  parameters: readonly VoiceToolParameter[];
  /** O endereço da ferramenta (`https://alfred…/voice/tools/<nome>`), onde a Ultravox faz o POST. `null`: ferramenta de CLIENTE. */
  url: string | null;
}

export interface CallRequestInput {
  systemPrompt: string;
  tools: readonly VoiceToolSpec[];
  /** O token DESTA chamada. Contém segredo: nunca registrar. */
  token: string;
  maxDurationSeconds: number;
  languageHint?: string;
  temperature?: number;
  model?: string | null;
  voice?: string | null;
  /** Encerrar após este silêncio do dono, em segundos (5 a 600); ausente: a chamada só termina pelo dono ou pelo prazo. */
  idleCloseSeconds?: number;
}

/** O que o modelo diz antes de desligar por silêncio. */
export const IDLE_CLOSE_MESSAGE = 'Fico por aqui. É só me chamar.';

export function buildCallRequest(input: CallRequestInput): UltravoxCallRequest {
  if (
    !Number.isInteger(input.maxDurationSeconds) ||
    input.maxDurationSeconds < MIN_CALL_SECONDS ||
    input.maxDurationSeconds > MAX_CALL_SECONDS
  ) {
    throw new UltravoxError(
      'bad_request',
      `a duração da chamada deve ser de ${MIN_CALL_SECONDS} a ${MAX_CALL_SECONDS} segundos`,
    );
  }
  const request = {
    systemPrompt: input.systemPrompt,
    ...(input.model ? { model: input.model } : {}),
    ...(input.voice ? { voice: input.voice } : {}),
    languageHint: input.languageHint ?? 'pt-BR',
    temperature: input.temperature ?? 0.2,
    maxDuration: `${input.maxDurationSeconds}s`,
    ...(input.idleCloseSeconds === undefined
      ? {}
      : {
          inactivityMessages: [
            {
              duration: `${input.idleCloseSeconds}s`,
              message: IDLE_CLOSE_MESSAGE,
              endBehavior: 'END_BEHAVIOR_HANG_UP_SOFT' as const,
            },
          ],
        }),
    selectedTools: input.tools.map((tool) => {
      const common = {
        modelToolName: tool.name,
        description: tool.description,
        ...(tool.parameters.length === 0
          ? {}
          : {
              dynamicParameters: tool.parameters.map((parameter) => ({
                name: parameter.name,
                location: 'PARAMETER_LOCATION_BODY' as const,
                schema: { ...parameter.schema, description: parameter.description },
                required: parameter.required,
              })),
            }),
      };
      if (tool.url === null) return { temporaryTool: { ...common, client: {} } };
      return {
        temporaryTool: {
          ...common,
          http: { baseUrlPattern: tool.url, httpMethod: 'POST' as const },
          requirements: {
            httpSecurityOptions: {
              options: [
                {
                  requirements: {
                    [VOICE_TOKEN_REQUIREMENT]: { headerApiKey: { name: VOICE_TOKEN_HEADER } },
                  },
                },
              ],
            },
          },
        },
        authTokens: { [VOICE_TOKEN_REQUIREMENT]: input.token },
      };
    }),
  };
  const parsed = UltravoxCallRequest.safeParse(request);
  if (!parsed.success) {
    // Só o caminho do primeiro problema: a mensagem de um schema pode repetir o valor, e o valor pode ser o token.
    const where = parsed.error.issues[0]?.path.join('.') ?? '?';
    throw new UltravoxError(
      'bad_request',
      `o corpo da chamada foge do schema fixado (em ${where})`,
    );
  }
  return parsed.data;
}
