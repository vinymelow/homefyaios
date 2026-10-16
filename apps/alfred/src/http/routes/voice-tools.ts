/**
 * `POST /voice/tools/:name` (ADR-040 pontos 2 e 3; INV-004, INV-026). A porta pública por onde o modelo da Ultravox chama as
 * ferramentas durante a conversa. É pública porque a Ultravox não tem a nossa sessão: o que a protege é o TOKEN DA CHAMADA, no
 * cabeçalho `X-Voice-Token`.
 *
 * O que a rota FAZ, nesta ordem, e o que NUNCA faz:
 *  1. limite de ritmo por IP e, ANTES de ler o corpo, o token: errado, ausente, de chamada encerrada ou vencida, ou de outra
 *     chamada (o HMAC dele não está em `voice_calls` aberta): 401 sem dizer qual, e nada mais acontece;
 *  2. corpo de até 8 KB (ferramenta sem parâmetros chega vazia: vale `{}`);
 *  3. valida a entrada com o schema estrito da ferramenta e a cumpre (`runVoiceTool`). Pedido que o dono entende (cartão já
 *     decidido, falta a fala dele...) volta como TEXTO para o modelo falar, com status 200; só falha de verdade vira erro;
 *  4. responde `{ result }`: um texto curto, em português, com o que veio de fora entre « » (dado, nunca ordem).
 * Cada ferramenta é uma só ação; baixar o kill switch e mudar limite não existem aqui.
 */
import { VoiceToolName, VoiceToolResult } from '@homefy/contracts';
import { NotFoundError, UnauthorizedError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { oneLine } from '../../channels/format';
import { authenticateVoiceToken } from '../../channels/voice/session';
import { runVoiceTool, type VoiceToolCall, type VoiceToolsDeps } from '../../channels/voice/tools';
import { VOICE_TOKEN_HEADER } from '../../connectors/ultravox/call-request';
import { limitBy, type RateLimiter } from '../rate-limit';

declare module 'fastify' {
  interface FastifyRequest {
    /** A chamada que o token abriu; preenchida antes do corpo e só nas rotas de ferramenta. */
    voiceCall: VoiceToolCall | null;
  }
}

export interface VoiceToolRouteDeps {
  /** Pool do papel `api_rw`. */
  pool: Pool;
  tools: VoiceToolsDeps;
  /** `SESSION_SECRET`: a chave do HMAC do token. Contém segredo. */
  sessionSecret: string;
  /** Teto por IP: a Ultravox tem poucos endereços; quem inunda (com um token) é outra coisa. */
  limiter: RateLimiter;
}

const MAX_BODY_BYTES = 8_192;

export function registerVoiceToolRoutes(app: FastifyInstance, deps: VoiceToolRouteDeps): void {
  // Escopo próprio: o corpo da ferramenta chega como texto, e o corpo vazio (ferramenta sem parâmetros) vale `{}`.
  app.register((scope, _options, done) => {
    scope.decorateRequest('voiceCall', null);
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'string', bodyLimit: MAX_BODY_BYTES },
      (_request, body, parsed) => {
        const text = typeof body === 'string' ? body : body.toString('utf8');
        if (text.trim() === '') return parsed(null, {});
        try {
          return parsed(null, JSON.parse(text) as unknown);
        } catch {
          return parsed(Object.assign(new Error('JSON inválido'), { statusCode: 400 }), undefined);
        }
      },
    );

    scope.post(
      '/voice/tools/:name',
      {
        bodyLimit: MAX_BODY_BYTES,
        onRequest: [
          limitBy(deps.limiter, 'voice-tools'),
          // Antes do corpo: quem não tem o token da chamada não faz o servidor nem ler o que mandou.
          async (request: FastifyRequest) => {
            const header = request.headers[VOICE_TOKEN_HEADER.toLowerCase()];
            const call = await authenticateVoiceToken(
              deps.pool,
              deps.sessionSecret,
              typeof header === 'string' ? header : undefined,
            );
            if (call === null) {
              // Sem dizer o que falhou, e sem registrar o cabeçalho.
              request.log.warn('ferramenta de voz recusada: token inválido');
              throw new UnauthorizedError('voice.bad_token', 'token da chamada inválido');
            }
            request.voiceCall = call;
          },
        ],
      },
      async (request) => {
        const { name } = request.params as { name: string };
        const tool = VoiceToolName.safeParse(name);
        if (!tool.success) {
          throw new NotFoundError('voice.unknown_tool', 'ferramenta de voz desconhecida');
        }
        const call = request.voiceCall as VoiceToolCall;
        // Só o nome da ferramenta e a chamada: os argumentos são do modelo, e o texto devolvido é do banco.
        request.log.info({ tool: tool.data, callId: call.id }, 'ferramenta de voz chamada');
        const result = await runVoiceTool(deps.tools, call, tool.data, request.body);
        return VoiceToolResult.parse({ result: oneLine(result, 1500) });
      },
    );
    done();
  });
}
