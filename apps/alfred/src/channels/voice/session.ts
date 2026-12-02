/**
 * A sessão de voz (ADR-040 pontos 1, 2 e 5; RECONCILIATION G-86 a G-89; INV-026). Quem cria a chamada é o servidor, para o dono
 * autenticado, e só com o teto diário de minutos definido: sem teto, sem sessão (INV-011, P-08).
 *
 *  - TETO: `voice.daily_minutes_cap` (minutos por dia do relógio do dono). O gasto do dia soma os segundos das chamadas que
 *    começaram nele; a que ainda está aberta conta pelo prazo INTEIRO (o limite superior), então o teto nunca é furado mesmo que o
 *    navegador some sem avisar. A chamada nova dura no máximo o que sobra do dia (`min(VOICE_MAX_CALL_SECONDS, sobra)`);
 *  - TOKEN: 32 bytes aleatórios, entregues à Ultravox em `authTokens` e guardados só como HMAC (`voice-token`). Vale até o fim da
 *    chamada e morre ao encerrar; um token nunca abre outra chamada;
 *  - LEDGER E CUSTO: `voice.session.started` ao criar e `voice.session.ended` ao encerrar (pelo navegador, ou pela varredura quando
 *    o prazo vence sem aviso, contando o prazo inteiro). O custo estimado (`segundos × VOICE_COST_PER_MINUTE_MICROS`) entra no
 *    `cost_ledger`; a fatura real da Ultravox manda, o estimado só protege o teto;
 *  - FALA: o navegador do dono relata a fala final do usuário (`reportHeard`), e só ela marca uma confirmação como ouvida. A fala
 *    não é guardada.
 *
 * Tudo roda na transação de quem chama (a rota guarda a resposta idempotente na mesma): o efeito e o registro valem juntos.
 */
import { randomBytes } from 'node:crypto';
import type {
  VoiceEndResponse,
  VoiceHeardResponse,
  VoiceSessionRequest,
  VoiceSessionResponse,
  VoiceTypedResponse,
} from '@homefy/contracts';
import { ConflictError, NotFoundError, dayBoundsUtc, localDate, uuidv7 } from '@homefy/core';
import type { Pool, PoolClient, Queryable } from '@homefy/db';
import { withTransaction } from '@homefy/db';
import type { VoiceConfig } from '../../config';
import {
  buildCallRequest,
  MIN_CALL_SECONDS,
  VOICE_TOKEN_PATTERN,
} from '../../connectors/ultravox/call-request';
import type { UltravoxClient } from '../../connectors/ultravox/client';
import { emit } from '../../ledger/emit';
import { keyedHash } from '../../lib/crypto';
import { readLimit } from '../../lib/limits';
import { noopLogger, type Logger } from '../../lib/logger';
import type { ChannelLimits } from '../limits';
import { matchesPhrase } from './phrase';
import { buildVoicePrompt } from './prompt';
import { hasQuotedContent, isPastedText } from './quoted';
import { voiceToolSpecs, type VoiceToolCall } from './tools';

export interface VoiceSessionDeps {
  /** Pool do papel `api_rw`. */
  pool: Pool;
  /** `null`: a voz não está ligada neste ambiente (`VOICE`: `off`). */
  ultravox: UltravoxClient | null;
  voice: Pick<
    VoiceConfig,
    'model' | 'voice' | 'maxCallSeconds' | 'confirmSeconds' | 'costPerMinuteMicros'
  >;
  limits: Pick<ChannelLimits, 'ownerTimeZone' | 'voiceIdleCloseSeconds'>;
  /** `SESSION_SECRET`: a chave do HMAC do token de voz. Contém segredo. */
  sessionSecret: string;
  /** O endereço público do Alfred (`ALFRED_PUBLIC_URL`), onde a Ultravox chama as ferramentas. */
  publicUrl: string;
  logger?: Logger;
  clock?: () => Date;
}

const CAP_KEY = 'voice.daily_minutes_cap';
const TOKEN_DOMAIN = 'voice-token';

/** O HMAC do token, em hexadecimal: o que o banco guarda (`voice_calls.token_hash`). */
export const hashVoiceToken = (secret: string, token: string): string =>
  keyedHash(secret, TOKEN_DOMAIN, token).toString('hex');

const nowOf = (deps: Pick<VoiceSessionDeps, 'clock'>): Date => (deps.clock ?? (() => new Date()))();

/** Os segundos de voz do dia do dono: chamadas encerradas pelo que duraram, as abertas pelo prazo inteiro. */
export async function usedVoiceSeconds(
  db: Queryable,
  timeZone: string,
  now: Date,
): Promise<number> {
  const day = localDate(now, timeZone);
  const { start, end } = dayBoundsUtc(day, timeZone);
  const { rows } = await db.query<{ used: number }>(
    `SELECT coalesce(sum(CASE WHEN ended_at IS NULL
                              THEN extract(epoch FROM expires_at - created_at)
                              ELSE seconds END), 0)::int AS used
       FROM voice_calls WHERE created_at >= $1 AND created_at < $2`,
    [start, end],
  );
  return rows[0]?.used ?? 0;
}

/**
 * `request.wake` (M12; ADR-054 ponto 3): a palavra de ativação chamou no computador do dono. A chamada nasce igual, com duas diferenças: a
 * Ultravox recebe o encerramento por silêncio (`voice.idle_close_seconds`) e o Ledger recebe `voice.wake` (o modelo e a pontuação; nunca
 * áudio). O botão continua sem nenhuma das duas.
 */
export async function createVoiceSession(
  deps: VoiceSessionDeps,
  tx: PoolClient,
  input: VoiceSessionRequest = {},
): Promise<VoiceSessionResponse> {
  if (deps.ultravox === null) {
    throw new ConflictError(
      'voice.not_configured',
      'A voz não está ligada neste ambiente (falta a chave da Ultravox).',
    );
  }
  // Uma criação por vez: a conta do teto e a gravação da chamada não se atropelam.
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['voice:session']);

  const capMinutes = await readLimit(tx, CAP_KEY);
  if (capMinutes === null) {
    throw new ConflictError(
      'voice.cap_missing',
      'Defina o teto diário de minutos de voz antes da primeira conversa (sem teto, não há voz).',
    );
  }
  const now = nowOf(deps);
  const used = await usedVoiceSeconds(tx, deps.limits.ownerTimeZone, now);
  const remaining = Math.floor(capMinutes * 60) - used;
  if (remaining < MIN_CALL_SECONDS) {
    throw new ConflictError(
      'voice.cap_reached',
      `O teto de voz de hoje (${capMinutes} min) já foi usado. A voz volta amanhã, ou suba o teto no Jarvis.`,
    );
  }
  const seconds = Math.min(deps.voice.maxCallSeconds, remaining);

  const callId = uuidv7();
  const token = randomBytes(32).toString('base64url');
  const prompt = buildVoicePrompt();
  const request = buildCallRequest({
    systemPrompt: prompt.text,
    tools: voiceToolSpecs(deps.publicUrl),
    token,
    maxDurationSeconds: seconds,
    model: deps.voice.model,
    voice: deps.voice.voice,
    ...(input.wake === undefined ? {} : { idleCloseSeconds: deps.limits.voiceIdleCloseSeconds }),
  });
  const created = await deps.ultravox.createCall(request);

  const { rows } = await tx.query<{ expires_at: Date }>(
    `INSERT INTO voice_calls (id, external_call_id, token_hash, prompt_hash, mode, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
     RETURNING expires_at`,
    [
      callId,
      created.callId,
      hashVoiceToken(deps.sessionSecret, token),
      prompt.hash,
      deps.ultravox.mode,
      seconds,
    ],
  );
  const expiresAt = (rows[0] as { expires_at: Date }).expires_at;
  await emit(tx, {
    type: 'voice.session.started',
    subject: { type: 'voice_call', id: callId },
    actor: 'operator',
    payload: {
      callId,
      externalCallId: created.callId,
      expiresAt: expiresAt.toISOString(),
      mode: deps.ultravox.mode,
    },
  });
  if (input.wake !== undefined) {
    await emit(tx, {
      type: 'voice.wake',
      subject: { type: 'voice_call', id: callId },
      actor: 'operator',
      payload: { callId, model: input.wake.model, score: input.wake.score },
    });
  }
  (deps.logger ?? noopLogger).info(
    { callId, seconds, mode: deps.ultravox.mode, wake: input.wake !== undefined },
    'conversa por voz iniciada',
  );
  return {
    callId,
    joinUrl: created.joinUrl,
    expiresAt: expiresAt.toISOString(),
    mode: deps.ultravox.mode,
  };
}

/**
 * Encerra a chamada: grava o fim, o custo estimado e o evento, de uma vez. `client`: o navegador desligou, vale o que durou (nunca
 * mais que o prazo). `expired`: o prazo venceu sem aviso, vale o prazo inteiro (o limite superior). Encerrar de novo devolve o
 * que já foi gravado.
 */
export async function endVoiceCall(
  deps: Pick<VoiceSessionDeps, 'voice' | 'logger'>,
  tx: PoolClient,
  callId: string,
  by: 'client' | 'expired',
): Promise<VoiceEndResponse> {
  const { rows } = await tx.query<{
    ended_at: Date | null;
    ended_by: 'client' | 'expired' | null;
    seconds: number | null;
    cost_usd_micros: string | null;
    planned: number;
    elapsed: number;
  }>(
    `SELECT ended_at, ended_by, seconds, cost_usd_micros::text AS cost_usd_micros,
            ceil(extract(epoch FROM expires_at - created_at))::int AS planned,
            ceil(extract(epoch FROM now() - created_at))::int AS elapsed
       FROM voice_calls WHERE id = $1 FOR UPDATE`,
    [callId],
  );
  const row = rows[0];
  if (row === undefined) {
    throw new NotFoundError('voice.call_not_found', 'Essa conversa por voz não existe.');
  }
  if (row.ended_at !== null) {
    return {
      callId,
      seconds: row.seconds ?? 0,
      costUsdMicros: Number(row.cost_usd_micros ?? 0),
      endedBy: row.ended_by ?? 'client',
      alreadyEnded: true,
    };
  }

  const seconds = by === 'expired' ? row.planned : Math.min(row.planned, Math.max(0, row.elapsed));
  const costUsdMicros = Math.ceil((seconds * deps.voice.costPerMinuteMicros) / 60);
  await tx.query(
    `UPDATE voice_calls SET ended_at = now(), ended_by = $2, seconds = $3, cost_usd_micros = $4 WHERE id = $1`,
    [callId, by, seconds, costUsdMicros],
  );
  await tx.query(
    `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros, ref_type, ref_id)
     VALUES ($1, 'ultravox', 'voice', $2, $3, 'voice_call', $4)`,
    [uuidv7(), seconds, costUsdMicros, callId],
  );
  await emit(tx, {
    type: 'voice.session.ended',
    subject: { type: 'voice_call', id: callId },
    actor: by === 'client' ? 'operator' : 'system',
    payload: { callId, seconds, costUsdMicros, endedBy: by },
    idempotencyKey: `voice:ended:${callId}`,
  });
  (deps.logger ?? noopLogger).info({ callId, seconds, by }, 'conversa por voz encerrada');
  return { callId, seconds, costUsdMicros, endedBy: by, alreadyEnded: false };
}

/**
 * O Jarvis do dono relata a fala final do usuário. Se ela é a frase de uma confirmação pendente desta chamada (e só se for a frase
 * inteira: `matchesPhrase`), a confirmação fica marcada como ouvida e a segunda fase do `decide` (ou do `undo_last`) pode valer. A fala
 * não é guardada. Se ela traz conteúdo citado de fora (`hasQuotedContent`, INV-004; ADR-054 ponto 4), a chamada fica marcada
 * (`untrusted_turn_at`) e as ferramentas de proposta recusam até a próxima fala sem citação, que limpa a marca.
 */
export async function reportHeard(
  tx: PoolClient,
  callId: string,
  utterance: string,
): Promise<VoiceHeardResponse> {
  const { rows: calls } = await tx.query(
    `SELECT 1 FROM voice_calls WHERE id = $1 AND ended_at IS NULL AND expires_at > now() FOR UPDATE`,
    [callId],
  );
  if (calls.length === 0) {
    throw new NotFoundError('voice.call_not_found', 'Essa conversa por voz não está aberta.');
  }
  const untrusted = hasQuotedContent(utterance);
  await tx.query(
    `UPDATE voice_calls SET untrusted_turn_at = CASE WHEN $2::boolean THEN now() ELSE NULL END WHERE id = $1`,
    [callId, untrusted],
  );
  // Uma fala com citação nunca é a frase de confirmação (a frase é só o verbo e o número).
  if (untrusted) return { matched: false, untrusted };
  const { rows } = await tx.query<{ id: string; phrase: string }>(
    `SELECT id, phrase FROM voice_confirmations
      WHERE call_id = $1 AND heard_at IS NULL AND consumed_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC
        FOR UPDATE`,
    [callId],
  );
  for (const pending of rows) {
    if (matchesPhrase(utterance, pending.phrase)) {
      await tx.query('UPDATE voice_confirmations SET heard_at = now() WHERE id = $1', [pending.id]);
      return { matched: true, untrusted };
    }
  }
  return { matched: false, untrusted };
}

/**
 * O dono DIGITOU algo na conversa (ADR-067). Só marca, na chamada, se o texto é conteúdo de fora (várias linhas, longo, citação): nesta vez as
 * ferramentas de proposta recusam (INV-004), e a próxima mensagem curta as religa. NUNCA toca em `voice_confirmations`: escrever "confirmo 214"
 * não confirma nada, porque só a fala do dono, relatada por `reportHeard`, vale como prova (INV-026). O texto não é guardado.
 */
export async function reportTyped(
  tx: PoolClient,
  callId: string,
  text: string,
): Promise<VoiceTypedResponse> {
  const { rows: calls } = await tx.query(
    `SELECT 1 FROM voice_calls WHERE id = $1 AND ended_at IS NULL AND expires_at > now() FOR UPDATE`,
    [callId],
  );
  if (calls.length === 0) {
    throw new NotFoundError('voice.call_not_found', 'Essa conversa por voz não está aberta.');
  }
  const untrusted = isPastedText(text);
  await tx.query(
    `UPDATE voice_calls SET untrusted_turn_at = CASE WHEN $2::boolean THEN now() ELSE NULL END WHERE id = $1`,
    [callId, untrusted],
  );
  return { untrusted };
}

/**
 * A chamada que o token de uma ferramenta abre, ou `null` (token ausente, de formato errado, desconhecido, de chamada encerrada ou
 * vencida). A busca é pelo HMAC do token (como a sessão do operador): quem lê a tabela não fabrica um token, e um token nunca abre
 * outra chamada.
 */
export async function authenticateVoiceToken(
  db: Queryable,
  secret: string,
  token: string | undefined,
): Promise<VoiceToolCall | null> {
  if (token === undefined || !VOICE_TOKEN_PATTERN.test(token)) return null;
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM voice_calls WHERE token_hash = $1 AND ended_at IS NULL AND expires_at > now()`,
    [hashVoiceToken(secret, token)],
  );
  const row = rows[0];
  return row === undefined ? null : { id: row.id };
}

/** Encerra as chamadas que passaram do prazo sem aviso do navegador, contando o prazo inteiro. Devolve quantas. */
export async function endExpiredVoiceCalls(
  deps: Pick<VoiceSessionDeps, 'pool' | 'voice' | 'logger'>,
): Promise<number> {
  const { rows } = await deps.pool.query<{ id: string }>(
    `SELECT id FROM voice_calls WHERE ended_at IS NULL AND expires_at <= now() ORDER BY expires_at LIMIT 20`,
  );
  let ended = 0;
  for (const { id } of rows) {
    const result = await withTransaction(deps.pool, (tx) => endVoiceCall(deps, tx, id, 'expired'));
    if (!result.alreadyEnded) ended += 1;
  }
  return ended;
}

export interface VoiceSweeperOptions {
  deps: Pick<VoiceSessionDeps, 'pool' | 'voice' | 'logger'>;
  /** Padrão: 60 s. */
  intervalMs?: number;
}

/** O temporizador da varredura: varrer duas vezes, ou em duas instâncias, é inofensivo (a linha é travada e só encerra uma vez). */
export class VoiceSweeper {
  readonly #deps: VoiceSweeperOptions['deps'];
  readonly #intervalMs: number;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<number> | null = null;

  constructor(options: VoiceSweeperOptions) {
    this.#deps = options.deps;
    this.#intervalMs = options.intervalMs ?? 60_000;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce().catch(() => undefined), this.#intervalMs);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight?.catch(() => undefined);
  }

  /** Uma varredura. Chamadas simultâneas se fundem numa só; uma falha vai para o log e não derruba o processo. */
  runOnce(): Promise<number> {
    this.#inFlight ??= endExpiredVoiceCalls(this.#deps)
      .catch((error: unknown) => {
        (this.#deps.logger ?? noopLogger).error(
          { err: error },
          'a varredura das conversas por voz falhou; nova tentativa no próximo intervalo',
        );
        return 0;
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }
}
