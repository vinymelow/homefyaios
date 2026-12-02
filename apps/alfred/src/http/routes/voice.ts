/**
 * As rotas da voz que o Jarvis do dono chama (`/api/voice/session*`; ADR-040; INV-026): cookie de sessão, CSRF e, onde criar custa
 * dinheiro, `Idempotency-Key`. A chamada nasce aqui, no servidor, e o navegador só recebe o endereço para entrar nela.
 *
 *  - `POST /api/voice/session`            cria a chamada (teto diário de minutos definido, ou não há voz); devolve o `joinUrl`. Com
 *                                         `{ wake }` (M12), a palavra de ativação chamou: `voice.wake` no Ledger e fecho por silêncio;
 *  - `POST /api/voice/session/:id/heard`  o Jarvis relata a fala final do dono. É o que marca a confirmação do `decide` como
 *                                         ouvida (a prova de fala, G-86). A fala NÃO é guardada nem entra no Ledger, e repetir o
 *                                         relato é inofensivo, por isso a rota não usa `Idempotency-Key`;
 *  - `POST /api/voice/session/:id/end`    encerra a chamada (grava o fim, o custo estimado e o evento). Encerrar de novo devolve o
 *                                         que já foi gravado, então o navegador pode chamá-la ao fechar a aba.
 */
import {
  VoiceEndResponse,
  VoiceHeardRequest,
  VoiceHeardResponse,
  VoiceSessionRequest,
  VoiceSessionResponse,
  VoiceTypedRequest,
  VoiceTypedResponse,
} from '@homefy/contracts';
import { NotFoundError } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import {
  createVoiceSession,
  endVoiceCall,
  reportHeard,
  reportTyped,
  type VoiceSessionDeps,
} from '../../channels/voice/session';
import { runIdempotent } from '../idempotency';

export interface VoiceRouteDeps {
  pool: Pool;
  session: VoiceSessionDeps;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function callIdOf(params: unknown): string {
  const { callId } = params as { callId: string };
  if (!UUID.test(callId)) {
    throw new NotFoundError('voice.call_not_found', 'Essa conversa por voz não existe.');
  }
  return callId;
}

export function registerVoiceRoutes(api: FastifyInstance, deps: VoiceRouteDeps): void {
  api.post('/voice/session', async (request, reply) => {
    const body = VoiceSessionRequest.parse(request.body ?? {});
    return runIdempotent(deps.pool, request, reply, 'POST /api/voice/session', body, async (tx) => {
      const session = await createVoiceSession(deps.session, tx, body);
      return { status: 201, body: VoiceSessionResponse.parse(session) };
    });
  });

  api.post('/voice/session/:callId/heard', async (request) => {
    const callId = callIdOf(request.params);
    const { utterance } = VoiceHeardRequest.parse(request.body);
    const result = await withTransaction(deps.pool, (tx) => reportHeard(tx, callId, utterance));
    // Nunca o texto da fala: só se ela valeu, e se trazia citação (INV-004).
    request.log.info(
      { callId, matched: result.matched, untrusted: result.untrusted },
      'fala do dono relatada',
    );
    return VoiceHeardResponse.parse(result);
  });

  api.post('/voice/session/:callId/typed', async (request) => {
    const callId = callIdOf(request.params);
    const { text } = VoiceTypedRequest.parse(request.body);
    const result = await withTransaction(deps.pool, (tx) => reportTyped(tx, callId, text));
    // Nunca o texto: só se ele é conteúdo de fora (INV-004). O texto digitado NUNCA confirma uma decisão (INV-026).
    request.log.info({ callId, untrusted: result.untrusted }, 'texto digitado na conversa por voz');
    return VoiceTypedResponse.parse(result);
  });

  api.post('/voice/session/:callId/end', async (request) => {
    const callId = callIdOf(request.params);
    const result = await withTransaction(deps.pool, (tx) =>
      endVoiceCall(deps.session, tx, callId, 'client'),
    );
    return VoiceEndResponse.parse(result);
  });
}
