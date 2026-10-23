/**
 * Os rascunhos de e-mail do A9 na API (M7; T-723; G-179):
 *
 *   GET  /api/retention/drafts             a versão mais recente de cada fluxo, com o conteúdo para o dono copiar
 *   POST /api/retention/drafts             o dono pede um rascunho novo de UM fluxo (o A9 escreve a versão seguinte)
 *   POST /api/retention/drafts/:id/pasted  o dono diz que colou o rascunho no Klaviyo (registro dele, não uma ação do Alfred)
 *
 * A API não escreve e-mail nem fala com o Klaviyo (INV-001): ela só ENFILEIRA o pedido (`retention.draft`), na mesma transação da idempotência;
 * quem escreve é o `alfred-agents`. Só um pedido espera por vez (409, não empilha custo). O conteúdo é lido de volta com o contrato do agente: o que
 * não bate não chega à tela.
 */
import {
  RetentionDraftAccepted,
  RetentionDraftRequest,
  RetentionDraftsResponse,
  RetentionPastedResponse,
  type RetentionDraftView,
} from '@homefy/contracts/retention';
import { RetentionDraft } from '@homefy/contracts/agents';
import { ConflictError, NotFoundError, uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { emit } from '../../ledger/emit';
import type { JobQueue } from '../../lib/queue';
import { RETENTION_QUEUES } from '../../retention/queues';
import { runIdempotent } from '../idempotency';
import { problemFor, sendProblem } from '../problem';

export interface RetentionRouteDeps {
  pool: Pool;
  /** A fila. `null`/ausente = o A9 não está ligado neste processo (503). */
  jobs: JobQueue | null | undefined;
}

interface Row {
  id: string;
  flow: RetentionDraftView['flow'];
  version: number;
  created_at: Date;
  content: unknown;
  pasted_at: Date | null;
}

export function registerRetentionRoutes(api: FastifyInstance, deps: RetentionRouteDeps): void {
  const { pool, jobs } = deps;

  api.get('/retention/drafts', async () => {
    const { rows } = await pool.query<Row>(
      `SELECT DISTINCT ON (d.flow) d.id, d.flow, d.version, d.created_at, d.content, p.pasted_at
         FROM retention_drafts d LEFT JOIN retention_draft_pastes p ON p.draft_id = d.id
        ORDER BY d.flow, d.version DESC`,
    );
    const drafts = rows.map((row): RetentionDraftView => {
      const draft = RetentionDraft.parse(row.content);
      return {
        id: row.id,
        flow: row.flow,
        version: row.version,
        createdAt: row.created_at.toISOString(),
        flowName: draft.flow_name,
        trigger: draft.trigger,
        markets: draft.markets,
        exclusions: draft.exclusions,
        emails: draft.emails,
        offerId: draft.offer_id,
        assumptions: draft.assumptions,
        ownerNote: draft.owner_note,
        pastedAt: row.pasted_at ? row.pasted_at.toISOString() : null,
      };
    });
    return RetentionDraftsResponse.parse({ drafts });
  });

  api.post('/retention/drafts', async (request, reply) => {
    const body = RetentionDraftRequest.parse(request.body);
    if (!jobs) {
      return sendProblem(
        request,
        reply,
        problemFor(503, 'retention.unavailable', 'Rascunhos de e-mail indisponíveis', {
          detail: 'O redator de e-mails não está ligado neste ambiente.',
        }),
      );
    }
    return runIdempotent(pool, request, reply, 'POST /api/retention/drafts', body, async (tx) => {
      const requestId = uuidv7();
      const id = await jobs.send(RETENTION_QUEUES.draft, { flow: body.flow, requestId }, { tx });
      if (id === null) {
        throw new ConflictError(
          'retention.draft_pending',
          'Já há um rascunho na fila. Espere ele terminar.',
        );
      }
      return {
        status: 202,
        body: RetentionDraftAccepted.parse({ requestId, flow: body.flow }),
      };
    });
  });

  api.post<{ Params: { id: string } }>('/retention/drafts/:id/pasted', async (request, reply) => {
    const id = request.params.id;
    return runIdempotent(
      pool,
      request,
      reply,
      'POST /api/retention/drafts/:id/pasted',
      { id },
      async (tx) => {
        const found = await tx.query<{ flow: RetentionDraftView['flow']; version: number }>(
          `SELECT flow, version FROM retention_drafts WHERE id = $1`,
          [id],
        );
        const draft = found.rows[0];
        if (!draft)
          throw new NotFoundError('retention.draft_not_found', 'Rascunho não encontrado.');
        // Marcar de novo devolve o primeiro registro: o que o dono fez fica como foi.
        const inserted = await tx.query<{ pasted_at: Date }>(
          `INSERT INTO retention_draft_pastes (id, draft_id) VALUES ($1, $2)
           ON CONFLICT (draft_id) DO NOTHING RETURNING pasted_at`,
          [uuidv7(), id],
        );
        const first =
          inserted.rows[0]?.pasted_at ??
          (
            await tx.query<{ pasted_at: Date }>(
              `SELECT pasted_at FROM retention_draft_pastes WHERE draft_id = $1`,
              [id],
            )
          ).rows[0]?.pasted_at;
        if (!first)
          throw new NotFoundError('retention.draft_not_found', 'Rascunho não encontrado.');
        if (inserted.rowCount === 1) {
          await emit(tx, {
            type: 'retention.draft.pasted',
            subject: { type: 'retention_draft', id },
            actor: 'operator',
            payload: { draftId: id, flow: draft.flow, version: draft.version },
            idempotencyKey: `retention-draft-pasted:${id}`,
          });
        }
        return {
          status: 200,
          body: RetentionPastedResponse.parse({ draftId: id, pastedAt: first.toISOString() }),
        };
      },
    );
  });
}
