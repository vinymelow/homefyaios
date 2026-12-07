/**
 * Os rascunhos de e-mail do A9 na API (M7; T-723; G-179):
 *
 *   GET  /api/retention/drafts             a versão mais recente de cada fluxo, com o conteúdo para o dono copiar
 *   POST /api/retention/drafts             o dono pede um rascunho novo de UM fluxo (o A9 escreve a versão seguinte)
 *   POST /api/retention/drafts/:id/pasted  o dono diz que colou o rascunho no Klaviyo (registro dele, não uma ação do Alfred)
 *   POST /api/retention/drafts/:id/klaviyo abre o cartão "Criar rascunho no Klaviyo" (T-730; ADR-071): quem cria é o executor X3, DEPOIS da
 *                                          aprovação do dono, e só em rascunho (nunca agenda nem envia)
 *
 * A API não escreve e-mail nem fala com o Klaviyo (INV-001): ela só ENFILEIRA o pedido (`retention.draft`), na mesma transação da idempotência;
 * quem escreve é o `alfred-agents`. Só um pedido espera por vez (409, não empilha custo). O conteúdo é lido de volta com o contrato do agente: o que
 * não bate não chega à tela.
 */
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import {
  RetentionDraftAccepted,
  RetentionDraftRequest,
  RetentionDraftsResponse,
  RetentionKlaviyoRequested,
  RetentionPastedResponse,
  type KlaviyoDraftStatus,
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

const ACTION_KLAVIYO_DRAFT = 'retention.klaviyo_draft' as const;
/** Quanto o cartão espera pelo dono (o mesmo prazo de POL-KLAVIYO-001). */
const KLAVIYO_CARD_TTL_SECONDS = 7 * 24 * 3_600;
/** Os estados em que o cartão ainda vale: abrir outro seria duplicar. */
const OPEN_STATUSES = ['pending_policy', 'allowed', 'awaiting_approval', 'approved', 'executing'];

interface Row {
  id: string;
  flow: RetentionDraftView['flow'];
  version: number;
  created_at: Date;
  content: unknown;
  brief: string | null;
  pasted_at: Date | null;
  k_proposal_id: string | null;
  k_status: string | null;
  k_error: string | null;
  k_mode: 'real' | 'fake' | null;
  k_template_ids: string[] | null;
  k_campaign_id: string | null;
  k_created_proposal: string | null;
}

/** O estado do rascunho no Klaviyo, do registro (criado) ou da última proposta. Cartão rejeitado ou vencido = nunca pedido (pode pedir de novo). */
function klaviyoOf(row: Row): KlaviyoDraftStatus | null {
  if (row.k_created_proposal !== null && row.k_template_ids) {
    return {
      state: 'created',
      proposalId: row.k_created_proposal,
      campaignId: row.k_campaign_id,
      templateIds: row.k_template_ids,
      mode: row.k_mode,
      error: null,
    };
  }
  if (row.k_proposal_id === null || row.k_status === null) return null;
  const base = { proposalId: row.k_proposal_id, campaignId: null, templateIds: [], mode: null };
  if (row.k_status === 'failed')
    return { ...base, state: 'failed', error: (row.k_error ?? 'Falhou.').slice(0, 300) };
  if (row.k_status === 'executing' || row.k_status === 'approved' || row.k_status === 'allowed')
    return { ...base, state: 'creating', error: null };
  if (row.k_status === 'pending_policy' || row.k_status === 'awaiting_approval')
    return { ...base, state: 'awaiting_approval', error: null };
  return null;
}

export function registerRetentionRoutes(api: FastifyInstance, deps: RetentionRouteDeps): void {
  const { pool, jobs } = deps;

  api.get('/retention/drafts', async () => {
    const { rows } = await pool.query<Row>(
      `SELECT DISTINCT ON (d.flow) d.id, d.flow, d.version, d.created_at, d.content, d.brief, p.pasted_at,
              kp.id AS k_proposal_id, kp.status AS k_status, ka.error AS k_error,
              kd.mode AS k_mode, kd.template_ids AS k_template_ids, kd.campaign_id AS k_campaign_id,
              kd.proposal_id AS k_created_proposal
         FROM retention_drafts d
         LEFT JOIN retention_draft_pastes p ON p.draft_id = d.id
         LEFT JOIN retention_klaviyo_drafts kd ON kd.draft_id = d.id
         LEFT JOIN LATERAL (
           SELECT id, status FROM proposals
            WHERE action_type = '${ACTION_KLAVIYO_DRAFT}' AND target ->> 'draftId' = d.id::text
            ORDER BY created_at DESC, id DESC LIMIT 1
         ) kp ON true
         LEFT JOIN actions ka ON ka.proposal_id = kp.id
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
        brief: row.brief,
        klaviyo: klaviyoOf(row),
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
      const id = await jobs.send(
        RETENTION_QUEUES.draft,
        { flow: body.flow, requestId, ...(body.brief === undefined ? {} : { brief: body.brief }) },
        { tx },
      );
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

  api.post<{ Params: { id: string } }>('/retention/drafts/:id/klaviyo', async (request, reply) => {
    const id = request.params.id;
    return runIdempotent(
      pool,
      request,
      reply,
      'POST /api/retention/drafts/:id/klaviyo',
      { id },
      async (tx) => {
        // Um pedido por vez para o mesmo rascunho: a trava evita dois cartões abertos ao mesmo tempo.
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          `retention-klaviyo:${id}`,
        ]);
        const found = await tx.query<{
          flow: RetentionDraftView['flow'];
          version: number;
          content: unknown;
          brief: string | null;
        }>(`SELECT flow, version, content, brief FROM retention_drafts WHERE id = $1`, [id]);
        const row = found.rows[0];
        if (!row) throw new NotFoundError('retention.draft_not_found', 'Rascunho não encontrado.');
        const created = await tx.query(
          `SELECT 1 FROM retention_klaviyo_drafts WHERE draft_id = $1`,
          [id],
        );
        if (created.rowCount)
          throw new ConflictError(
            'retention.klaviyo_already_created',
            'Este rascunho já está no Klaviyo. Peça uma versão nova ao A9 para criar outro.',
          );
        const open = await tx.query<{ id: string }>(
          `SELECT id FROM proposals
            WHERE action_type = $1 AND target ->> 'draftId' = $2 AND status::text = ANY($3::text[])
            ORDER BY created_at DESC LIMIT 1`,
          [ACTION_KLAVIYO_DRAFT, id, OPEN_STATUSES],
        );
        const already = open.rows[0]?.id;
        if (already)
          return {
            status: 200,
            body: RetentionKlaviyoRequested.parse({ draftId: id, proposalId: already }),
          };
        const draft = RetentionDraft.parse(row.content);
        const parts = parseProposalParts(ACTION_KLAVIYO_DRAFT, {
          target: { type: 'retention_draft', draftId: id },
          payload: { flow: row.flow, version: row.version, emails: draft.emails.length },
        });
        const proposalId = uuidv7();
        const first = draft.emails[0];
        // O pedido é do DONO (botão no Jarvis): a proposta nasce como `operator`, e o motor de políticas abre o cartão (POL-KLAVIYO-001, nível 4).
        const rationale =
          row.flow === 'campaign'
            ? `Criar no Klaviyo a campanha "${draft.flow_name}" v${String(row.version)} em RASCUNHO (assunto: "${(first?.subject ?? '').slice(0, 80)}"). Nada é agendado nem enviado: você confere o público e envia no Klaviyo.`
            : `Criar no Klaviyo ${String(draft.emails.length)} templates em RASCUNHO do fluxo "${draft.flow_name}" v${String(row.version)}. O fluxo em si você monta no Klaviyo; nada é enviado.`;
        const risk = PROPOSAL_CONTRACTS[ACTION_KLAVIYO_DRAFT].risk;
        await tx.query(
          `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
           VALUES ($1, 'operator', $2, $3::jsonb, $4::jsonb, $5, $6, 0, now() + make_interval(secs => $7))`,
          [
            proposalId,
            ACTION_KLAVIYO_DRAFT,
            JSON.stringify(parts.target),
            JSON.stringify(parts.payload),
            rationale,
            risk,
            KLAVIYO_CARD_TTL_SECONDS,
          ],
        );
        await emit(tx, {
          type: 'proposal.created',
          subject: { type: 'proposal', id: proposalId },
          actor: 'operator',
          payload: { proposalId, actionType: ACTION_KLAVIYO_DRAFT, risk },
        });
        return {
          status: 201,
          body: RetentionKlaviyoRequested.parse({ draftId: id, proposalId }),
        };
      },
    );
  });
}
