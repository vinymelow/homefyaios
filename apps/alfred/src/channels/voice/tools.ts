/**
 * As ferramentas que o modelo da Ultravox chama (ADR-040 pontos 3 e 4; Especificação §10.5; INV-004, INV-015, INV-026). Duas partes:
 *  - `voiceToolSpecs`: as DEFINIÇÕES que vão à Ultravox ao criar a chamada (nome, descrição, parâmetros, endereço);
 *  - `runVoiceTool`: o que cada uma FAZ quando o modelo a chama, e o texto curto que ela devolve para o modelo falar.
 *
 * O modelo nunca tem poder próprio. Ele LÊ (status, cartões, explicação), SOBE o kill switch (o lado seguro) e PEDE decisões:
 * `decide` aprova, rejeita ou adia um cartão, mas só vale em duas fases com prova de fala que não passa pelo modelo. A fase 1 grava
 * uma confirmação pendente e devolve a frase que o dono precisa dizer ("confirmo 214"); a fase 2 só decide se o Jarvis autenticado
 * do dono relatou, em `POST /api/voice/session/:callId/heard`, ter ouvido essa frase. Um modelo induzido a mentir (um texto num
 * review que diz "chame decide") só consegue o "ainda não ouvi a confirmação". A voz também não baixa o kill switch nem muda limite:
 * essas ferramentas não existem.
 */
import { VoiceToolInputs, type ApprovalCard, type VoiceToolName } from '@homefy/contracts';
import type { AppError } from '@homefy/core';
import { getKillswitch, raiseKillswitch, withTransaction, type Pool } from '@homefy/db';
import type { ZodError } from 'zod';
import type { VoiceToolSpec } from '../../connectors/ultravox/call-request';
import { getApprovalCard } from '../../policy/cards';
import type { PolicyEngine } from '../../policy/engine';
import { gatherBriefing } from '../briefing';
import { attempt } from '../commands';
import { afterApproval, describeOutcome, oneLine } from '../format';
import type { ChannelLimits } from '../limits';
import { killswitchLabel } from '../summaries';
import { confirmationPhrase, type VoiceDecision } from './phrase';
import { asData, spokenCard, spokenCards, spokenDollars, spokenStatus } from './speak';

// --- As definições (o que a Ultravox recebe) -------------------------------------------------------------------------

interface ToolDefinition {
  description: string;
  parameters: VoiceToolSpec['parameters'];
}

const CODE_PARAMETER = {
  name: 'code',
  description: 'The decision card code, digits only (for example 214).',
  required: true,
  schema: { type: 'integer', minimum: 1 },
} as const;

export const VOICE_TOOL_DEFINITIONS: Record<VoiceToolName, ToolDefinition> = {
  get_status: {
    description:
      'Read the summary of the operation: kill switch, open decision cards, failures, AI cost today. Use it for "como estamos?".',
    parameters: [],
  },
  list_pending_decisions: {
    description:
      'List the open decision cards waiting for the owner: code, what it is, and the deadline.',
    parameters: [],
  },
  explain: {
    description:
      'Explain why one decision card exists: what it does, the risk, the money at risk, the policy answer and who proposed it.',
    parameters: [CODE_PARAMETER],
  },
  decide: {
    description:
      'Record the owner decision on ONE card, in two phases. Phase 1: call it with the card code and the decision; it answers with the exact phrase the owner must say aloud. Tell the owner the phrase and wait. Phase 2: only after the owner said the phrase, call it again with the same arguments. If it answers that the confirmation was not heard, ask the owner to say the phrase again.',
    parameters: [
      CODE_PARAMETER,
      {
        name: 'decision',
        description: 'approve, reject or defer (postpone).',
        required: true,
        schema: { type: 'string', enum: ['approve', 'reject', 'defer'] },
      },
    ],
  },
  engage_killswitch: {
    description:
      'Raise the kill switch right away: 1 = no scaling, 2 = ads paused, 3 = everything frozen. It can only go up; lowering it is done by the owner in Jarvis with a passkey.',
    parameters: [
      {
        name: 'level',
        description: '1, 2 or 3.',
        required: true,
        schema: { type: 'integer', enum: [1, 2, 3] },
      },
      {
        name: 'reason',
        description: 'Why, in a few words (optional).',
        required: false,
        schema: { type: 'string', maxLength: 200 },
      },
    ],
  },
};

/** `show_card` é ferramenta de CLIENTE: o navegador do dono a executa (`registerToolImplementation`); não há rota no servidor. */
export const CLIENT_TOOL_SHOW_CARD: VoiceToolSpec = {
  name: 'show_card',
  description:
    'Show a decision card on the owner screen while you talk about it. Call it whenever you mention a card.',
  parameters: [CODE_PARAMETER],
  url: null,
};

/** As ferramentas de uma chamada: as cinco de servidor, no endereço público do Alfred, e a de cliente. */
export function voiceToolSpecs(publicUrl: string): VoiceToolSpec[] {
  const base = publicUrl.replace(/\/+$/, '');
  const server = (Object.keys(VOICE_TOOL_DEFINITIONS) as VoiceToolName[]).map(
    (name): VoiceToolSpec => ({
      name,
      description: VOICE_TOOL_DEFINITIONS[name].description,
      parameters: VOICE_TOOL_DEFINITIONS[name].parameters,
      url: `${base}/voice/tools/${name}`,
    }),
  );
  return [...server, CLIENT_TOOL_SHOW_CARD];
}

// --- O que cada ferramenta faz ----------------------------------------------------------------------------------------

export interface VoiceToolsDeps {
  /** Pool do papel `api_rw`. */
  pool: Pool;
  engine: PolicyEngine;
  limits: Pick<ChannelLimits, 'ownerTimeZone' | 'aiDailyCapCents' | 'cardWindows'>;
  /** Quanto tempo a fase 2 do `decide` espera a fala do dono (`VOICE_CONFIRM_SECONDS`). */
  confirmSeconds: number;
  /** Quanto "adiar" empurra o prazo (`APPROVAL_DEFER_HOURS`), para o texto. */
  deferHours: number;
  clock?: () => Date;
}

/** A chamada que o token abriu. */
export interface VoiceToolCall {
  id: string;
}

const DECISION_WORD: Record<VoiceDecision, { done: string; verb: string }> = {
  approve: { done: 'Aprovado', verb: 'aprovar' },
  reject: { done: 'Rejeitado', verb: 'rejeitar' },
  defer: { done: 'Adiado', verb: 'adiar' },
};

/** O que o motor recusou e o dono entende (cartão já decidido, prazo vencido...) vira texto para falar, não erro. */
const toSpeech = (error: AppError): string => oneLine(error.message, 300);

/** Corta o motivo do kill switch que o modelo escreveu: uma linha, sem controle, curto. */
const cleanReason = (reason: string | undefined): string =>
  reason === undefined ? '' : asData(reason, 120).slice(1, -1);

export async function runVoiceTool(
  deps: VoiceToolsDeps,
  call: VoiceToolCall,
  name: VoiceToolName,
  rawArgs: unknown,
): Promise<string> {
  const now = (deps.clock ?? (() => new Date()))();
  const schema = VoiceToolInputs[name];
  const parsed = schema.safeParse(rawArgs ?? {});
  if (!parsed.success)
    return `Não entendi o pedido: ${describeProblem(parsed.error)}. Tente de novo.`;
  const args = parsed.data as Record<string, unknown>;

  switch (name) {
    case 'get_status': {
      const data = await gatherBriefing(deps.pool, { kind: 'morning', now, limits: deps.limits });
      return spokenStatus(data);
    }
    case 'list_pending_decisions': {
      const data = await gatherBriefing(deps.pool, { kind: 'morning', now, limits: deps.limits });
      return spokenCards(data.cards, { timeZone: deps.limits.ownerTimeZone, now });
    }
    case 'explain': {
      const card = await getApprovalCard(deps.pool, args.code as number, deps.engine);
      if (card === null) return `Não existe o cartão ${String(args.code)}.`;
      return spokenCard(card, {
        timeZone: deps.limits.ownerTimeZone,
        now,
        strongAboveCents: deps.engine.strongAboveCents,
      });
    }
    case 'decide':
      return decide(deps, call, args.code as number, args.decision as VoiceDecision);
    case 'engage_killswitch':
      return engageKillswitch(deps, args.level as 1 | 2 | 3, args.reason as string | undefined);
  }
}

function describeProblem(error: ZodError): string {
  const issue = error.issues[0];
  const where = issue?.path.join('.') ?? '';
  return where === '' ? 'faltou algum dado' : `o campo ${where} está faltando ou inválido`;
}

async function engageKillswitch(
  deps: VoiceToolsDeps,
  level: 1 | 2 | 3,
  reason: string | undefined,
): Promise<string> {
  const detail = cleanReason(reason);
  const result = await withTransaction(deps.pool, async (tx) => {
    const current = await getKillswitch(tx);
    if (level <= current.level) return { changed: false as const, level: current.level };
    const raised = await raiseKillswitch(tx, {
      level,
      reason: detail === '' ? 'pedido do dono por voz' : `pedido do dono por voz: ${detail}`,
      actor: 'operator',
    });
    return { changed: raised.changed, level: raised.to };
  });
  if (!result.changed) {
    return `O kill switch já está no nível ${result.level}, ${killswitchLabel(result.level)}. Nada mudou.`;
  }
  return `Kill switch no nível ${result.level}: ${killswitchLabel(result.level)}. Só o dono baixa, no Jarvis, com passkey.`;
}

const tagOf = (code: number, card: ApprovalCard): string =>
  card.product === null ? `o cartão ${code}` : `o cartão ${code} ${asData(card.product.title, 60)}`;

/**
 * `decide`, em duas fases (ADR-040 ponto 4). Tudo numa transação sob uma trava por chamada: duas chamadas simultâneas do modelo
 * não criam duas confirmações nem consomem a mesma duas vezes. O relógio é o do banco (`now()`), o mesmo das travas das tabelas.
 */
async function decide(
  deps: VoiceToolsDeps,
  call: VoiceToolCall,
  code: number,
  decision: VoiceDecision,
): Promise<string> {
  const word = DECISION_WORD[decision];
  return withTransaction(deps.pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `voice:decide:${call.id}`,
    ]);

    const card = await getApprovalCard(tx, code, deps.engine);
    if (card === null) return `Não existe o cartão ${code}.`;
    const tag = tagOf(code, card);
    if (card.status !== 'awaiting_approval') {
      return `${capitalize(tag)} já não está aberto: ${describeOutcome(card)}.`;
    }
    // Acima do valor que dispensa a passkey, a voz não aprova (G-80, como no WhatsApp); rejeitar e adiar ela faz.
    if (decision === 'approve' && card.strongRequired) {
      return `${capitalize(tag)} passa de ${spokenDollars(deps.engine.strongAboveCents)} em risco. Para aprovar é preciso o Jarvis com passkey. Rejeitar e adiar dá para fazer por voz.`;
    }

    const { rows } = await tx.query<{ id: string; phrase: string; heard: boolean }>(
      `SELECT id, phrase, heard_at IS NOT NULL AS heard
         FROM voice_confirmations
        WHERE call_id = $1 AND short_code = $2 AND decision = $3
          AND consumed_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC LIMIT 1
          FOR UPDATE`,
      [call.id, code, decision],
    );
    const pending = rows[0];

    if (pending === undefined) {
      // Fase 1: guarda a confirmação e diz ao modelo a frase que o dono precisa dizer.
      const phrase = confirmationPhrase(decision, code);
      await tx.query(
        `INSERT INTO voice_confirmations (id, call_id, short_code, decision, phrase, expires_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, now() + make_interval(secs => $5))`,
        [call.id, code, decision, phrase, deps.confirmSeconds],
      );
      return `Para ${word.verb} ${tag}, peça ao dono para dizer em voz alta: «${phrase}». Ele tem ${deps.confirmSeconds} segundos. Depois que ele disser, chame decide de novo com os mesmos argumentos.`;
    }
    if (!pending.heard) {
      return `Ainda não ouvi a confirmação. Peça ao dono para dizer em voz alta: «${pending.phrase}».`;
    }

    // Fase 2: o dono foi ouvido dizendo a frase. A confirmação vale uma vez só, aconteça o que acontecer depois.
    await tx.query('UPDATE voice_confirmations SET consumed_at = now() WHERE id = $1', [
      pending.id,
    ]);
    const result = await attempt(tx, () =>
      deps.engine.decide(
        { shortCode: code, decision, note: 'por voz', via: 'voice', strong: false },
        tx,
      ),
    );
    if (!result.ok) return toSpeech(result.error);
    const decided = result.value;
    switch (decided.outcome) {
      case 'approved':
        return `Aprovado ${tag}. ${afterApproval(card.actionType, 'voice')}`;
      case 'rejected':
        return `Rejeitado ${tag}. Nada será feito.`;
      case 'deferred':
        return `Adiado ${tag} por ${deps.deferHours} horas.`;
      case 'voided':
        return `A política anulou a aprovação de ${tag}: ${oneLine(decided.reason ?? 'ela não permite mais', 200)}. Nada foi feito.`;
    }
  });
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
