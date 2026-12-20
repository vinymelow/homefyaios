/**
 * O executor do comentário → direct (M15; ADR-073 pontos 5 e 7): cumpre `social.comment_reply` como X3 (mensagens de saída). O ÚNICO código com o
 * token da Página (INV-001). Uma proposta, uma resposta privada, com o link do produto DAQUELE post.
 *
 * O laço (o mesmo dos outros executores, `store.ts`):
 *   a. a proposta precisa estar liberada (`allowed` pela POL-SOCIAL-001 ou `approved` pelo dono); `startAction` passa a `executing` e o banco
 *      confere prazo, DENY e kill switch (INV-002);
 *   b. reavalia a política com os fatos de AGORA (`judgeExecution`): o comentário ainda sem resposta, no prazo, o produto ainda ativo e ligado,
 *      o teto do dia. Mudou: a ação termina `failed` e nada sai;
 *   c. grava o `rollback` ANTES do envio (INV-003) e envia;
 *   d. numa transação: `social_comment_replies` + `social.comment.replied` + a conclusão da ação (INV-009).
 *
 * Falha temporária da Meta (limite de chamadas, 5xx, rede): sobe como erro e a fila tenta de novo. Repetir é seguro: a Meta aceita UMA resposta
 * por comentário, então um envio que chegou e se repete só volta recusado, nunca vira uma segunda mensagem. Recusa de verdade (prazo, comentário
 * apagado, token): `failed` com uma frase curta; o dono é avisado. Nada que a Meta devolve vai para a frase (INV-004).
 *
 * Desfazer: uma mensagem enviada não se apaga pela API. O `rollback` registra o id da mensagem (`meta:message:<id>`) para o dono achar no
 * direct; reverter é com ele (INV-006: nada é apagado automaticamente).
 */
import { uuidv7 } from '@homefy/core';
import { CommentReplyPayload, CommentReplyTarget } from '@homefy/contracts/proposals';
import { getKillswitch, parseDbError, type Pool } from '@homefy/db';
import { evaluate, judgeExecution, type PolicyConfig, type ReleasedBy } from '@homefy/policy';
import { isMetaSocialError, type MetaSocialError } from '../connectors/meta-social/errors';
import type { MetaSocialWriter } from '../connectors/meta-social/writer';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import { loadSnapshot } from '../policy/facts';
import { requestDecision } from '../policy/stored';
import { loadSocialConfig, type SocialConfig } from '../social/config';
import { liveProduct, loadComment } from '../social/resolve';
import {
  correlationOf,
  findAction,
  findActionByProposal,
  finishFailed,
  finishSucceeded,
  loadProposal,
  recordRollback,
  startAction,
  wasApproved,
  X3_IDENTITY,
  type Cause,
} from './store';

export const ACTION_SOCIAL_REPLY = 'social.comment_reply';
const MAX_MESSAGE = 1_000;

export interface SocialReplyExecutorOptions {
  /** Pool do `executor_rw`. */
  pool: Pool;
  writer: MetaSocialWriter;
  policy: PolicyConfig;
  /** `knowledge/ops/social.yaml`. Padrão: o arquivo, lido a cada envio. */
  config?: () => SocialConfig;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
  clock?: () => Date;
  logger?: Logger;
}

export type SocialReplyOutcome =
  | 'ignored'
  | 'not_released'
  | 'already_succeeded'
  | 'already_failed'
  | 'already_rolled_back'
  | 'sent'
  | 'failed';

const IGNORED_TAGS = new Set([
  'PROPOSAL_NOT_RELEASED',
  'PROPOSAL_WITHOUT_ALLOW',
  'PROPOSAL_WITHOUT_APPROVAL',
  'PROPOSAL_EXPIRED',
  'PROPOSAL_DENIED',
  'KILLSWITCH_FROZEN',
]);

/** O link do produto, com a UTM que diz de onde veio a venda. */
export function productUrl(
  config: SocialConfig,
  input: { handle: string; platform: string; postId: string },
): string {
  const url = new URL(`${config.store_url}/products/${encodeURIComponent(input.handle)}`);
  url.searchParams.set('utm_source', input.platform);
  url.searchParams.set('utm_medium', config.utm.medium);
  url.searchParams.set('utm_campaign', config.utm.campaign);
  url.searchParams.set('utm_content', input.postId);
  return url.toString();
}

/** A mensagem do modelo de `social.yaml`: só `{title}` e `{url}`. */
export function replyText(config: SocialConfig, input: { title: string; url: string }): string {
  return config.message_template
    .replaceAll('{title}', input.title)
    .replaceAll('{url}', input.url)
    .slice(0, MAX_MESSAGE);
}

/** A frase para o dono: curta, sem o que a Meta respondeu (INV-004). */
function messageOf(error: MetaSocialError): string {
  switch (error.reason) {
    case 'unauthorized':
      return 'A Meta recusou o token da Página (confira em Conexões: precisa das permissões de mensagem do Instagram e da Página).';
    case 'rejected':
      return 'A Meta recusou a resposta (o comentário pode ter sido apagado, já respondido ou passado do prazo de 7 dias).';
    case 'bad_response':
      return 'A Meta respondeu num formato inesperado; não dá para confirmar o envio.';
    default:
      return 'A Meta não respondeu a tempo; o direct não saiu.';
  }
}

class Refusal extends Error {}

export class SocialReplyExecutor {
  readonly #pool: Pool;
  readonly #writer: MetaSocialWriter;
  readonly #policy: PolicyConfig;
  readonly #config: () => SocialConfig;
  readonly #root: string | undefined;
  readonly #clock: () => Date;
  readonly #log: Logger;

  constructor(options: SocialReplyExecutorOptions) {
    this.#pool = options.pool;
    this.#writer = options.writer;
    this.#policy = options.policy;
    this.#config = options.config ?? (() => loadSocialConfig());
    this.#root = options.root;
    this.#clock = options.clock ?? (() => new Date());
    this.#log = options.logger ?? noopLogger;
  }

  handles(actionType: string): boolean {
    return actionType === ACTION_SOCIAL_REPLY;
  }

  async run(proposalId: string, eventId: string | null): Promise<{ outcome: SocialReplyOutcome }> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal || proposal.actionType !== ACTION_SOCIAL_REPLY) return { outcome: 'ignored' };
    const existing = await findActionByProposal(this.#pool, proposalId);
    if (existing && existing.status !== 'started') {
      return { outcome: `already_${existing.status}` as SocialReplyOutcome };
    }
    if (!existing && proposal.status !== 'allowed' && proposal.status !== 'approved') {
      return { outcome: 'not_released' };
    }
    const target = CommentReplyTarget.safeParse(proposal.target);
    const payload = CommentReplyPayload.safeParse(proposal.payload);
    if (!target.success || !payload.success) return { outcome: 'ignored' };

    const releasedBy: ReleasedBy = (await wasApproved(this.#pool, proposalId))
      ? 'approved'
      : 'allowed';
    const cause: Cause = {
      correlationId: await correlationOf(this.#pool, proposal),
      causationId: eventId,
    };
    let actionId: string;
    if (existing) actionId = existing.id;
    else {
      try {
        actionId = await startAction(this.#pool, {
          proposal,
          request: {
            commentId: target.data.commentId,
            platform: payload.data.platform,
            postId: payload.data.postId,
            productId: payload.data.productId,
            source: payload.data.source,
            releasedBy,
            mode: this.#writer.mode,
          },
          cause,
          identity: X3_IDENTITY,
        });
      } catch (error) {
        // O banco decide se a proposta pode executar (INV-002): outra passada ganhou, venceu o prazo, o kill switch subiu. Nenhuma ação nasceu.
        if (IGNORED_TAGS.has(parseDbError(error).tag ?? '')) return { outcome: 'not_released' };
        throw error;
      }
    }

    const fail = async (message: string, extra: Record<string, unknown> = {}) => {
      await finishFailed(this.#pool, {
        actionId,
        proposalId,
        cause,
        identity: X3_IDENTITY,
        message,
        response: { sent: false, mode: this.#writer.mode, ...extra },
      });
      this.#log.warn({ proposalId }, 'direct do comentário não enviado');
      return { outcome: 'failed' as const };
    };

    let text: string;
    let comment: NonNullable<Awaited<ReturnType<typeof loadComment>>>;
    let reevaluation: Record<string, unknown>;
    try {
      const config = this.#config();
      const loaded = await loadComment(this.#pool, target.data.commentId);
      if (!loaded)
        throw new Refusal('O comentário desta proposta não existe mais; nada foi enviado.');
      comment = loaded;
      if ((await getKillswitch(this.#pool)).level >= 3) {
        throw new Refusal('O kill switch está no nível 3 (congelado): nada foi enviado.');
      }
      reevaluation = await this.#reevaluate(proposal, releasedBy);
      const product = await liveProduct(this.#pool, payload.data.productId);
      if (!product) throw new Refusal('O produto não está mais ativo na loja; nada foi enviado.');
      text = replyText(config, {
        title: product.title,
        url: productUrl(config, {
          handle: product.handle,
          platform: comment.platform,
          postId: comment.postId,
        }),
      });
    } catch (error) {
      if (error instanceof Refusal) return fail(error.message);
      throw error;
    }

    // INV-003: como achar o que saiu fica gravado ANTES do envio. O id da mensagem entra na conclusão.
    const pendingRef = `${this.#writer.mode === 'fake' ? 'fake:' : ''}meta:comment:${comment.platform}:${comment.commentId}`;
    const current = await findAction(this.#pool, actionId);
    if (current?.rollback === null || current?.rollback === undefined) {
      await recordRollback(this.#pool, actionId, { kind: 'meta_message', ref: pendingRef });
    }

    let messageId: string | null;
    try {
      ({ messageId } = await this.#writer.sendPrivateReply({
        platform: comment.platform,
        commentId: comment.commentId,
        text,
      }));
    } catch (error) {
      if (isMetaSocialError(error)) {
        if (error.retryable) throw error; // a fila tenta de novo; a Meta nunca aceita duas respostas ao mesmo comentário
        return fail(messageOf(error), { reevaluation, reason: error.reason });
      }
      throw error;
    }

    const rollbackRef =
      messageId === null
        ? pendingRef
        : `${this.#writer.mode === 'fake' ? 'fake:' : ''}meta:message:${messageId}`.slice(0, 200);
    await finishSucceeded(this.#pool, {
      actionId,
      proposalId,
      cause,
      identity: X3_IDENTITY,
      response: { sent: true, mode: this.#writer.mode, reevaluation },
      rollback: { kind: 'meta_message', ref: rollbackRef },
      externalRef: rollbackRef,
      inside: async (tx) => {
        await tx.query(
          `INSERT INTO social_comment_replies
             (id, comment_id, proposal_id, product_id, source, mode, message_id, rollback_ref)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (comment_id) DO NOTHING`,
          [
            uuidv7(),
            comment.id,
            proposalId,
            payload.data.productId,
            payload.data.source,
            this.#writer.mode,
            messageId === null ? null : messageId.slice(0, 200),
            rollbackRef,
          ],
        );
        await emit(tx, {
          type: 'social.comment.replied',
          subject: { type: 'social_comment', id: comment.id },
          actor: X3_IDENTITY.actor,
          payload: {
            commentId: comment.id,
            proposalId,
            platform: comment.platform,
            productId: payload.data.productId,
            source: payload.data.source,
            mode: this.#writer.mode,
            rollbackRef,
          },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `social.comment.replied:${actionId}`,
        });
      },
    });
    this.#log.info({ proposalId, mode: this.#writer.mode }, 'direct do comentário enviado');
    return { outcome: 'sent' };
  }

  /** INV-002: os fatos de AGORA. Mudou o que liberou a proposta: nada sai. */
  async #reevaluate(
    proposal: NonNullable<Awaited<ReturnType<typeof loadProposal>>>,
    releasedBy: ReleasedBy,
  ): Promise<Record<string, unknown>> {
    const snapshot = await loadSnapshot(this.#pool, proposal, {
      now: this.#clock(),
      root: this.#root,
    });
    const fresh = evaluate(
      {
        actionType: proposal.actionType,
        risk: proposal.risk,
        moneyAtRiskCents: proposal.moneyAtRiskCents,
      },
      snapshot,
      this.#policy,
    );
    const atRequest = await requestDecision(this.#pool, proposal.id);
    if (releasedBy === 'approved' && !atRequest) {
      throw new Refusal(
        'A proposta foi aprovada, mas a decisão do pedido não está registrada; por segurança, nada foi enviado.',
      );
    }
    const judgement = judgeExecution(releasedBy, atRequest ?? fresh, fresh);
    if (!judgement.valid) throw new Refusal(`${judgement.reason} Nada foi enviado.`);
    return {
      decision: fresh.decision,
      ruleIds: judgement.ruleIds,
      policyVersion: this.#policy.version,
    };
  }
}
