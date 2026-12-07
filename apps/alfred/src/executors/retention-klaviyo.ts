/**
 * O executor do rascunho no Klaviyo (T-730; ADR-071; RECONCILIATION C-23, Q-37): cumpre `retention.klaviyo_draft` como X3, depois da APROVAÇÃO do
 * dono. Para cada e-mail do rascunho do A9 monta o HTML por código (`retention/email-html.ts`) e cria um template; se o rascunho é `campaign`, cria
 * ainda a campanha em RASCUNHO com o público de `retention.yaml`. Nunca agenda nem envia (o escritor nem tem esse método); nunca apaga (INV-006).
 *
 * Segue o laço comum (store.ts): a proposta vira `executing` e a ação `started` ANTES do efeito; cada template criado é gravado no `rollback` da ação
 * na hora (INV-003), então uma retomada não cria de novo o que já existe. A conclusão grava `retention_klaviyo_drafts` e emite
 * `retention.klaviyo.drafted` na mesma transação. Uma falha do Klaviyo termina a ação `failed`, com a frase para o dono e o que já foi criado:
 * não tenta de novo sozinha (o protocolo NL: parar e listar antes de repetir; INV-011).
 */
import { RetentionDraft } from '@homefy/contracts/agents';
import { KlaviyoDraftTarget } from '@homefy/contracts/proposals';
import { uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { KlaviyoWriteError, type KlaviyoDraftWriter } from '../connectors/klaviyo/drafts';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { RetentionConfig } from '../retention/config';
import { renderRetentionEmail } from '../retention/email-html';
import {
  correlationOf,
  findActionByProposal,
  finishFailed,
  finishSucceeded,
  loadProposal,
  recordRollback,
  startAction,
  wasApproved,
  X3_IDENTITY,
} from './store';

export const ACTION_KLAVIYO_DRAFT = 'retention.klaviyo_draft';

export interface RetentionKlaviyoExecutorOptions {
  /** Pool do `executor_rw`. */
  pool: Pool;
  writer: KlaviyoDraftWriter;
  /** `retention.yaml`: o remetente, o público da campanha e a etiqueta do nome. */
  config: RetentionConfig;
  /** O fuso da loja, para a data no nome do rascunho. */
  storeTimeZone: string;
  logger?: Logger;
}

interface Progress {
  kind: 'klaviyo_draft';
  mode: 'real' | 'fake';
  templateIds: string[];
  campaignId: string | null;
}

const isProgress = (value: unknown): value is Progress =>
  typeof value === 'object' &&
  value !== null &&
  (value as { kind?: unknown }).kind === 'klaviyo_draft' &&
  Array.isArray((value as { templateIds?: unknown }).templateIds);

const refOf = (p: Progress): string =>
  `${p.mode === 'fake' ? 'fake:' : ''}klaviyo:${p.campaignId ? `campaign:${p.campaignId};` : ''}template:${p.templateIds.join(',')}`.slice(
    0,
    400,
  );

/** A frase para o dono: curta, sem o corpo que o Klaviyo devolveu (INV-004). */
function messageOf(error: unknown): string {
  if (error instanceof KlaviyoWriteError) {
    switch (error.reason) {
      case 'unauthorized':
        return 'O Klaviyo recusou a chave (confira em Conexões se ela pode escrever templates e campanhas).';
      case 'rejected':
        return `O Klaviyo recusou o rascunho (${String(error.status)}). Nada foi enviado.`;
      case 'unavailable':
        return 'O Klaviyo não respondeu agora. Nada foi enviado; peça de novo mais tarde.';
      case 'unexpected':
        return 'O Klaviyo respondeu de um jeito inesperado. Confira no Klaviyo o que foi criado.';
    }
  }
  return 'Falha ao criar o rascunho no Klaviyo. Nada foi enviado.';
}

export class RetentionKlaviyoExecutor {
  readonly #pool: Pool;
  readonly #writer: KlaviyoDraftWriter;
  readonly #config: RetentionConfig;
  readonly #tz: string;
  readonly #log: Logger;

  constructor(options: RetentionKlaviyoExecutorOptions) {
    this.#pool = options.pool;
    this.#writer = options.writer;
    this.#config = options.config;
    this.#tz = options.storeTimeZone;
    this.#log = options.logger ?? noopLogger;
  }

  handles(actionType: string): boolean {
    return actionType === ACTION_KLAVIYO_DRAFT;
  }

  async run(proposalId: string, eventId: string | null): Promise<{ outcome: string }> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal || proposal.actionType !== ACTION_KLAVIYO_DRAFT) return { outcome: 'ignored' };
    const existing = await findActionByProposal(this.#pool, proposalId);
    if (existing && existing.status !== 'started') return { outcome: `already_${existing.status}` };
    // Nada vai ao Klaviyo sem a aprovação do dono (POL-KLAVIYO-001, nível 4; INV-002).
    if (!(await wasApproved(this.#pool, proposalId))) return { outcome: 'not_approved' };

    const target = KlaviyoDraftTarget.parse(proposal.target);
    const { rows } = await this.#pool.query<{
      flow: string;
      version: number;
      content: unknown;
      created_at: Date;
    }>(`SELECT flow, version, content, created_at FROM retention_drafts WHERE id = $1`, [
      target.draftId,
    ]);
    const row = rows[0];
    const draft = RetentionDraft.safeParse(row?.content);
    if (!row || !draft.success) return { outcome: 'draft_missing' };

    // Um rascunho, um registro no Klaviyo: se outra proposta já o criou, esta não cria de novo (os fatos já anulam o cartão; conferimos aqui também).
    if (!existing) {
      const done = await this.#pool.query(
        `SELECT 1 FROM retention_klaviyo_drafts WHERE draft_id = $1`,
        [target.draftId],
      );
      if (done.rowCount) return { outcome: 'already_drafted' };
    }

    const cause = {
      correlationId: await correlationOf(this.#pool, proposal),
      causationId: eventId,
    };
    const actionId =
      existing?.id ??
      (await startAction(this.#pool, {
        proposal,
        request: {
          draftId: target.draftId,
          flow: row.flow,
          version: row.version,
          emails: draft.data.emails.length,
          mode: this.#writer.mode,
        },
        cause,
        identity: X3_IDENTITY,
      }));
    const progress: Progress =
      existing && isProgress(existing.rollback)
        ? existing.rollback
        : { kind: 'klaviyo_draft', mode: this.#writer.mode, templateIds: [], campaignId: null };

    const k = this.#config.klaviyo;
    const day = new Intl.DateTimeFormat('pt-BR', {
      timeZone: this.#tz,
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    }).format(row.created_at);
    const base = `${k.name_tag} ${day} ${draft.data.flow_name} v${String(row.version)}`;

    try {
      for (const email of draft.data.emails.slice(progress.templateIds.length)) {
        const rendered = renderRetentionEmail(email);
        const id = await this.#writer.createTemplate({
          name: `${base} · ${email.name}`.slice(0, 200),
          html: rendered.html,
          text: rendered.text,
        });
        progress.templateIds.push(id);
        await recordRollback(this.#pool, actionId, { ...progress });
      }
      const first = draft.data.emails[0];
      if (row.flow === 'campaign' && progress.campaignId === null && first) {
        progress.campaignId = await this.#writer.createCampaignDraft({
          name: base.slice(0, 200),
          templateId: progress.templateIds[0] as string,
          subject: first.subject,
          previewText: first.preview,
          fromEmail: k.from_email,
          fromLabel: k.from_label,
          replyToEmail: k.reply_to_email,
          audience: k.campaign_audience,
        });
        await recordRollback(this.#pool, actionId, { ...progress });
      }
    } catch (error) {
      const message = messageOf(error);
      await finishFailed(this.#pool, {
        actionId,
        proposalId,
        cause,
        identity: X3_IDENTITY,
        message,
        response: {
          created: { ...progress },
          rollbackRef: progress.templateIds.length ? refOf(progress) : null,
        },
      });
      this.#log.warn(
        { proposalId, err: error instanceof Error ? error.name : 'erro' },
        'rascunho no Klaviyo falhou',
      );
      return { outcome: 'failed' };
    }

    const rollbackRef = refOf(progress);
    await finishSucceeded(this.#pool, {
      actionId,
      proposalId,
      cause,
      identity: X3_IDENTITY,
      response: { created: true, mode: progress.mode, scheduled: false, sent: false },
      rollback: { ...progress, ref: rollbackRef },
      externalRef: rollbackRef,
      inside: async (tx) => {
        await tx.query(
          `INSERT INTO retention_klaviyo_drafts (id, draft_id, proposal_id, mode, template_ids, campaign_id, rollback_ref)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (draft_id) DO NOTHING`,
          [
            uuidv7(),
            target.draftId,
            proposalId,
            progress.mode,
            progress.templateIds,
            progress.campaignId,
            rollbackRef,
          ],
        );
        await emit(tx, {
          type: 'retention.klaviyo.drafted',
          subject: { type: 'retention_draft', id: target.draftId },
          actor: X3_IDENTITY.actor,
          payload: {
            draftId: target.draftId,
            proposalId,
            mode: progress.mode,
            templateIds: progress.templateIds,
            campaignId: progress.campaignId,
            rollbackRef,
          },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `retention.klaviyo.drafted:${actionId}`,
        });
      },
    });
    this.#log.info(
      { proposalId, mode: progress.mode },
      'rascunho criado no Klaviyo (nada enviado)',
    );
    return { outcome: progress.mode === 'real' ? 'drafted' : 'drafted_fake' };
  }
}
