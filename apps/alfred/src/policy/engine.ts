/**
 * O motor de políticas (E3) no `alfred-api` (ADR-033, IMPLEMENTATION.md §9; RECONCILIATION G-46 a G-49).
 *
 * `evaluate()` (em `@homefy/policy`) é pura. Este arquivo é o que a cerca de banco, fila e Ledger:
 *
 *  - `evaluateProposal`  a proposta chegou (`proposal.created`): busca os fatos de agora, decide, grava a decisão com os
 *                        números exatos e, se for o caso, abre o cartão do dono. Tudo numa transação, com os eventos;
 *  - `decide`            o dono respondeu (aprovar, rejeitar, adiar). Aprovar RODA A POLÍTICA DE NOVO com fatos frescos
 *                        (§9.4): se o mundo piorou depois de ele ver o cartão, a aprovação é anulada com o motivo;
 *  - `expireDue`         o prazo passou: a proposta vira `expired` e NADA acontece (INV-011).
 *
 * Quem executa o que foi liberado é o `alfred-executor` (M3), e só pelo `mark_proposal()`, que confere de novo no banco.
 * Nenhum processo com LLM decide, avalia ou aprova (INV-001, ADR-033).
 */
import type { EventPayload } from '@homefy/contracts';
import { ConflictError, ForbiddenError, InvariantError, NotFoundError, uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type PoolClient, type Queryable } from '@homefy/db';
import {
  evaluate,
  judgeApproval,
  type ApprovalTerms,
  type Decision,
  type FailedCondition,
  type PolicyConfig,
} from '@homefy/policy';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import { loadSnapshot, type StoredProposal } from './facts';

/** Adiamentos permitidos quando a decisão não veio de uma regra (`DEFAULT`) e, portanto, não traz `max_defers`. */
const DEFAULT_MAX_DEFERS = 2;
const DEFAULT_DEFER_HOURS = 4;
/** US$ 100 (§11.2): acima disto, aprovar exige a passkey nos últimos 5 minutos. */
const DEFAULT_STRONG_ABOVE_CENTS = 10_000;

export interface PolicyEngineOptions {
  /** O pool do papel `api_rw` (o único que escreve `policy_decisions` e `approvals`, ADR-033). */
  pool: Pool;
  config: PolicyConfig;
  logger?: Logger;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
  /** Quanto "adiar" empurra o prazo, em horas (§9.4). */
  deferHours?: number;
  /** Valor em risco acima do qual aprovar exige confirmação forte, em centavos (§11.2). */
  strongAboveCents?: number;
  /** O "agora" dos fatos (ofertas e calendário são datas da loja). Os prazos usam o relógio do banco. */
  clock?: () => Date;
  /** Quem monta o retrato dos fatos. Os testes trocam para provar ramos que dependem de dados que o M2 ainda não tem. */
  loadFacts?: typeof loadSnapshot;
}

export type EvaluateResult =
  | { evaluated: false; reason: 'already_evaluated' }
  | {
      evaluated: true;
      decision: Decision['decision'];
      status: 'allowed' | 'awaiting_approval' | 'denied';
      shortCode: number | null;
    };

export type DecideInput = {
  shortCode: number;
  decision: 'approve' | 'reject' | 'defer';
  note: string;
  via: 'jarvis' | 'whatsapp' | 'voice';
  /** A confirmação forte (passkey recente) está em vigor. */
  strong: boolean;
};

export interface DecideResult {
  outcome: 'approved' | 'rejected' | 'deferred' | 'voided';
  shortCode: number;
  proposalId: string;
  proposalStatus: 'approved' | 'rejected' | 'awaiting_approval' | 'denied';
  expiresAt: Date;
  /** Se a aprovação foi anulada: a frase do motor. */
  reason: string | null;
  ruleIds: string[];
}

interface ProposalSql {
  id: string;
  run_id: string | null;
  proposed_by: string;
  action_type: string;
  target: Record<string, unknown>;
  payload: Record<string, unknown>;
  rationale: string;
  risk: 'low' | 'medium' | 'high';
  money_at_risk_cents: number;
  status: string;
  expires_at: Date;
  created_at: Date;
}

const toStored = (r: ProposalSql): StoredProposal => ({
  id: r.id,
  runId: r.run_id,
  proposedBy: r.proposed_by,
  actionType: r.action_type,
  target: r.target,
  payload: r.payload,
  rationale: r.rationale,
  risk: r.risk,
  moneyAtRiskCents: r.money_at_risk_cents,
  status: r.status,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

const PROPOSAL_COLUMNS = `p.id, p.run_id, p.proposed_by, p.action_type, p.target, p.payload, p.rationale, p.risk,
       p.money_at_risk_cents, p.status, p.expires_at, p.created_at`;

/** `FailedCondition` como vai para o JSON do banco (sem `undefined`). */
const failedJson = (failed: readonly FailedCondition[] | undefined): unknown[] =>
  (failed ?? []).map((c) => ({
    fact: c.fact,
    op: c.op,
    expected: c.expected ?? null,
    observed: c.observed ?? null,
  }));

/** O caminho inverso: a decisão gravada de volta no formato do motor (só o que `judgeApproval` lê). */
const failedFromJson = (value: unknown): FailedCondition[] =>
  (Array.isArray(value) ? value : []).map((c: Record<string, unknown>) => ({
    fact: String(c.fact),
    op: c.op as FailedCondition['op'],
    expected: (c.expected ?? undefined) as FailedCondition['expected'],
    observed: (c.observed ?? undefined) as FailedCondition['observed'],
  }));

export class PolicyEngine {
  readonly #pool: Pool;
  readonly #config: PolicyConfig;
  readonly #log: Logger;
  readonly #root: string | undefined;
  readonly #deferHours: number;
  readonly #strongAbove: number;
  readonly #clock: () => Date;
  readonly #loadFacts: typeof loadSnapshot;

  constructor(options: PolicyEngineOptions) {
    this.#pool = options.pool;
    this.#config = options.config;
    this.#log = options.logger ?? noopLogger;
    this.#root = options.root;
    this.#deferHours = options.deferHours ?? DEFAULT_DEFER_HOURS;
    this.#strongAbove = options.strongAboveCents ?? DEFAULT_STRONG_ABOVE_CENTS;
    this.#clock = options.clock ?? (() => new Date());
    this.#loadFacts = options.loadFacts ?? loadSnapshot;
  }

  /** A versão (hash) do conjunto de regras que decide: vai em cada `policy_decisions.policy_version`. */
  get policyVersion(): string {
    return this.#config.version;
  }

  /** Valor em risco acima do qual aprovar exige a confirmação forte. */
  get strongAboveCents(): number {
    return this.#strongAbove;
  }

  /** Quantos adiamentos a regra permite (e o padrão quando a decisão não veio de uma regra). */
  maxDefersFor(ruleId: string | undefined): number {
    return (
      this.#config.rules.find((r) => r.id === ruleId)?.approval.maxDefers ?? DEFAULT_MAX_DEFERS
    );
  }

  // --- 1. A proposta chegou ----------------------------------------------------------------------------------------

  /**
   * Decide uma proposta nova. Idempotente: a linha da proposta é travada e só `pending_policy` é avaliada, então um job
   * entregue duas vezes (ou dois workers) não produz duas decisões, dois cartões nem dois eventos.
   */
  async evaluateProposal(
    proposalId: string,
    cause: { eventId: string; correlationId: string } | null = null,
  ): Promise<EvaluateResult> {
    return withTransaction(this.#pool, async (tx): Promise<EvaluateResult> => {
      const proposal = await lockProposal(tx, proposalId);
      if (!proposal) throw new InvariantError(`a proposta ${proposalId} não existe`);
      if (proposal.status !== 'pending_policy')
        return { evaluated: false, reason: 'already_evaluated' };

      const snapshot = await this.#loadFacts(tx, proposal, {
        now: this.#clock(),
        root: this.#root,
      });
      const decision = evaluate(
        {
          actionType: proposal.actionType,
          risk: proposal.risk,
          moneyAtRiskCents: proposal.moneyAtRiskCents,
        },
        snapshot,
        this.#config,
      );
      const correlationId = cause?.correlationId ?? (await correlationOf(tx, proposal));
      const causationId = cause?.eventId ?? null;
      await this.#recordDecision(tx, proposal.id, decision, 'request');

      let shortCode: number | null = null;
      let status: 'allowed' | 'awaiting_approval' | 'denied';
      let approvalEvent: EventPayload<'approval.requested'> | null = null;
      let approvalId: string | null = null;

      if (decision.decision === 'ALLOW') {
        status = 'allowed';
        await tx.query(`UPDATE proposals SET status = 'allowed' WHERE id = $1`, [proposal.id]);
      } else if (decision.decision === 'DENY') {
        status = 'denied';
        await tx.query(`UPDATE proposals SET status = 'denied' WHERE id = $1`, [proposal.id]);
      } else {
        status = 'awaiting_approval';
        // A regra pode ESTENDER o prazo da proposta, nunca encurtá-lo (ADR-033; o banco também recusa encolher). A conta é
        // feita no banco, sem passar o instante por um `Date` do JavaScript (que perde os microssegundos e encolheria o prazo).
        const moved = await tx.query<{ expires_at: Date }>(
          `UPDATE proposals
              SET status = 'awaiting_approval',
                  expires_at = GREATEST(expires_at, now() + make_interval(secs => $2))
            WHERE id = $1
        RETURNING expires_at`,
          [proposal.id, (decision.approval?.expiresInMs ?? 0) / 1000],
        );
        const deadline = (moved.rows[0] as { expires_at: Date }).expires_at;
        approvalId = uuidv7();
        const inserted = await tx.query<{ short_code: number }>(
          `INSERT INTO approvals (id, proposal_id, expires_at)
           SELECT $1, id, expires_at FROM proposals WHERE id = $2
        RETURNING short_code`,
          [approvalId, proposal.id],
        );
        shortCode = (inserted.rows[0] as { short_code: number }).short_code;
        approvalEvent = {
          proposalId: proposal.id,
          shortCode,
          expiresAt: deadline.toISOString(),
          channels: channelsOf(decision.approval),
        };
      }

      await emit(tx, {
        type: 'policy.decided',
        subject: { type: 'proposal', id: proposal.id },
        actor: 'engine:E3',
        payload: {
          proposalId: proposal.id,
          decision: decision.decision,
          ruleIds: decision.ruleIds,
        },
        correlationId,
        causationId,
        idempotencyKey: `policy.decided:${proposal.id}:request`,
      });
      if (approvalEvent && approvalId) {
        await emit(tx, {
          type: 'approval.requested',
          subject: { type: 'approval', id: approvalId },
          actor: 'system',
          payload: approvalEvent,
          correlationId,
          causationId,
          idempotencyKey: `approval.requested:${proposal.id}`,
        });
      }
      await this.#emitLimitBreached(
        tx,
        proposal.id,
        decision,
        correlationId,
        causationId,
        'request',
      );

      this.#log.info(
        {
          proposalId: proposal.id,
          action: proposal.actionType,
          decision: decision.decision,
          rules: decision.ruleIds,
          shortCode,
        },
        'proposta avaliada pela política',
      );
      return { evaluated: true, decision: decision.decision, status, shortCode };
    });
  }

  // --- 2. O dono respondeu -----------------------------------------------------------------------------------------

  async decide(input: DecideInput, tx?: PoolClient): Promise<DecideResult> {
    // Dentro da transação da rota (que também guarda a resposta idempotente), ou numa própria (testes, chamadas internas).
    return tx
      ? this.#decide(tx, input)
      : withTransaction(this.#pool, (own) => this.#decide(own, input));
  }

  async #decide(tx: PoolClient, input: DecideInput): Promise<DecideResult> {
    const { rows } = await tx.query<
      ProposalSql & {
        approval_id: string;
        short_code: number;
        approval_expires_at: Date;
        approval_decision: 'approve' | 'reject' | 'defer' | null;
        now: Date;
      }
    >(
      `SELECT ${PROPOSAL_COLUMNS}, a.id AS approval_id, a.short_code, a.expires_at AS approval_expires_at,
              a.decision AS approval_decision, now() AS now
         FROM approvals a JOIN proposals p ON p.id = a.proposal_id
        WHERE a.short_code = $1
          FOR UPDATE OF a, p`,
      [input.shortCode],
    );
    const row = rows[0];
    if (!row) {
      throw new NotFoundError('approval.not_found', `Não existe o cartão #${input.shortCode}.`);
    }
    const proposal = toStored(row);
    const code = `#${row.short_code}`;

    // A primeira resposta válida vence; as outras recebem "já decidido" (§9.4).
    if (row.approval_decision === 'approve' || row.approval_decision === 'reject') {
      throw new ConflictError(
        'approval.already_decided',
        `O cartão ${code} já foi decidido (${row.approval_decision === 'approve' ? 'aprovado' : 'rejeitado'}).`,
      );
    }
    if (proposal.status !== 'awaiting_approval') {
      throw new ConflictError(
        'approval.not_open',
        `O cartão ${code} não está mais aberto (a proposta está ${proposal.status}).`,
      );
    }
    if (row.approval_expires_at <= row.now) {
      throw new ConflictError(
        'approval.expired',
        `O prazo do cartão ${code} venceu: nada foi feito. Se ainda quiser, o Alfred precisa propor de novo.`,
      );
    }

    const correlationId = await correlationOf(tx, proposal);
    const decided = (decision: 'approve' | 'reject' | 'defer'): Promise<unknown> =>
      emit(tx, {
        type: 'approval.decided',
        subject: { type: 'approval', id: row.approval_id },
        actor: 'operator',
        payload: {
          proposalId: proposal.id,
          shortCode: row.short_code,
          decision,
          via: input.via,
        },
        correlationId,
      });

    if (input.decision === 'reject') {
      await tx.query(
        `UPDATE approvals SET decision = 'reject', decided_at = now(), decided_via = $2, note = $3 WHERE id = $1`,
        [row.approval_id, input.via, input.note || null],
      );
      await tx.query(`UPDATE proposals SET status = 'rejected' WHERE id = $1`, [proposal.id]);
      await decided('reject');
      return {
        outcome: 'rejected',
        shortCode: row.short_code,
        proposalId: proposal.id,
        proposalStatus: 'rejected',
        expiresAt: row.approval_expires_at,
        reason: null,
        ruleIds: [],
      };
    }

    if (input.decision === 'defer') {
      const atRequest = await requestDecision(tx, proposal.id);
      const max = this.maxDefersFor(atRequest?.ruleIds[0]);
      const used = await countDefers(tx, row.approval_id);
      if (used >= max) {
        throw new ConflictError(
          'approval.defer_limit',
          `O cartão ${code} já foi adiado ${used} ${used === 1 ? 'vez' : 'vezes'}: decida agora ou deixe vencer.`,
        );
      }
      const pushed = await tx.query<{ expires_at: Date }>(
        `UPDATE approvals SET decision = 'defer', decided_at = now(), decided_via = $2, note = $3,
                expires_at = expires_at + make_interval(hours => $4)
          WHERE id = $1 RETURNING expires_at`,
        [row.approval_id, input.via, input.note || null, this.#deferHours],
      );
      const expiresAt = (pushed.rows[0] as { expires_at: Date }).expires_at;
      // O cartão e a proposta andam juntos (o mesmo instante, copiado dentro do banco).
      await tx.query(
        `UPDATE proposals SET expires_at = (SELECT expires_at FROM approvals WHERE id = $2) WHERE id = $1`,
        [proposal.id, row.approval_id],
      );
      await decided('defer');
      return {
        outcome: 'deferred',
        shortCode: row.short_code,
        proposalId: proposal.id,
        proposalStatus: 'awaiting_approval',
        expiresAt,
        reason: null,
        ruleIds: [],
      };
    }

    // --- Aprovar: confirmação forte para valor alto, e a política roda de novo com fatos frescos ---
    if (proposal.moneyAtRiskCents > this.#strongAbove && !input.strong) {
      throw new ForbiddenError(
        'auth.recent_passkey_required',
        'Este valor em risco exige a sua passkey (biometria) para aprovar.',
      );
    }
    const before = await requestDecision(tx, proposal.id);
    if (!before) {
      throw new InvariantError(
        `a proposta ${proposal.id} está no cartão mas não tem decisão de pedido`,
      );
    }
    const snapshot = await this.#loadFacts(tx, proposal, { now: this.#clock(), root: this.#root });
    const fresh = evaluate(
      {
        actionType: proposal.actionType,
        risk: proposal.risk,
        moneyAtRiskCents: proposal.moneyAtRiskCents,
      },
      snapshot,
      this.#config,
    );
    const judgement = judgeApproval(before, fresh);
    await tx.query(
      `UPDATE approvals SET decision = 'approve', decided_at = now(), decided_via = $2, note = $3 WHERE id = $1`,
      [row.approval_id, input.via, input.note || null],
    );
    await decided('approve');

    if (judgement.valid) {
      await this.#recordDecision(tx, proposal.id, fresh, 'approval');
      await tx.query(`UPDATE proposals SET status = 'approved' WHERE id = $1`, [proposal.id]);
      return {
        outcome: 'approved',
        shortCode: row.short_code,
        proposalId: proposal.id,
        proposalStatus: 'approved',
        expiresAt: row.approval_expires_at,
        reason: null,
        ruleIds: judgement.ruleIds,
      };
    }

    // Anulada: o dono aprovou, mas o mundo piorou depois de ele ver o cartão (ou a política agora nega). Fica registrado como
    // uma decisão DENY do momento da aprovação, a proposta vira `denied` e nada será executado.
    const voided: Decision = {
      decision: 'DENY',
      ruleIds: judgement.ruleIds,
      reason: judgement.reason,
      facts: fresh.facts,
      ...(fresh.failed ? { failed: fresh.failed } : {}),
    };
    await this.#recordDecision(tx, proposal.id, voided, 'approval');
    await tx.query(`UPDATE proposals SET status = 'denied' WHERE id = $1`, [proposal.id]);
    await emit(tx, {
      type: 'policy.decided',
      subject: { type: 'proposal', id: proposal.id },
      actor: 'engine:E3',
      payload: { proposalId: proposal.id, decision: 'DENY', ruleIds: judgement.ruleIds },
      correlationId,
      idempotencyKey: `policy.decided:${proposal.id}:approval`,
    });
    await this.#emitLimitBreached(tx, proposal.id, fresh, correlationId, null, 'approval');
    this.#log.warn(
      { proposalId: proposal.id, shortCode: row.short_code, rules: judgement.ruleIds },
      'aprovação anulada pela reavaliação da política',
    );
    return {
      outcome: 'voided',
      shortCode: row.short_code,
      proposalId: proposal.id,
      proposalStatus: 'denied',
      expiresAt: row.approval_expires_at,
      reason: judgement.reason,
      ruleIds: judgement.ruleIds,
    };
  }

  // --- 3. O prazo passou ---------------------------------------------------------------------------------------------

  /**
   * Vence as propostas que esperam o dono (`awaiting_approval`) ou a execução (`approved`) além do prazo: viram `expired` e
   * NADA acontece (§9.4, INV-011). Cada uma leva um `approval.expired`, que acorda o orquestrador. Idempotente e seguro com
   * várias instâncias (`SKIP LOCKED`). Devolve quantas venceram.
   */
  async expireDue(limit = 50): Promise<number> {
    return withTransaction(this.#pool, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        approval_id: string;
        short_code: number;
        run_id: string | null;
      }>(
        `SELECT p.id, p.run_id, a.id AS approval_id, a.short_code
           FROM proposals p JOIN approvals a ON a.proposal_id = p.id
          WHERE p.status IN ('awaiting_approval', 'approved') AND p.expires_at <= now()
          ORDER BY p.expires_at
          LIMIT $1
            FOR UPDATE OF p SKIP LOCKED`,
        [limit],
      );
      for (const r of rows) {
        await tx.query(`UPDATE proposals SET status = 'expired' WHERE id = $1`, [r.id]);
        await emit(tx, {
          type: 'approval.expired',
          subject: { type: 'approval', id: r.approval_id },
          actor: 'system',
          payload: { proposalId: r.id, shortCode: r.short_code },
          correlationId: r.run_id ? await runCorrelation(tx, r.run_id) : undefined,
          idempotencyKey: `approval.expired:${r.id}`,
        });
        this.#log.info(
          { proposalId: r.id, shortCode: r.short_code },
          'proposta vencida: nada foi feito',
        );
      }
      return rows.length;
    });
  }

  // --- Gravação -------------------------------------------------------------------------------------------------------

  async #recordDecision(
    tx: Queryable,
    proposalId: string,
    decision: Decision,
    moment: 'request' | 'approval',
  ): Promise<void> {
    await tx.query(
      `INSERT INTO policy_decisions
         (id, proposal_id, decision, rule_ids, policy_version, facts, moment, reason, failed)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb)`,
      [
        uuidv7(),
        proposalId,
        decision.decision,
        decision.ruleIds,
        this.#config.version,
        JSON.stringify(decision.facts),
        moment,
        decision.reason,
        JSON.stringify(failedJson(decision.failed)),
      ],
    );
  }

  /** Um teto estourado vai ao Ledger com o limite e o valor observado, para o HUD mostrar (§13.1). */
  async #emitLimitBreached(
    tx: Queryable,
    proposalId: string,
    decision: Decision,
    correlationId: string,
    causationId: string | null,
    moment: 'request' | 'approval',
  ): Promise<void> {
    const key = decision.limitBreached;
    if (decision.decision !== 'DENY' || !key) return;
    const limit = this.#config.limits.find((l) => l.key === key && decision.ruleIds.includes(l.id));
    const cap = decision.facts[`limit:${key}`];
    const observed = limit ? decision.facts[limit.observed] : undefined;
    // Teto indefinido ou sem o número observado: a negação tem motivo, mas não há valor para o HUD comparar.
    if (typeof cap !== 'number' || typeof observed !== 'number') return;
    await emit(tx, {
      type: 'limit.breached',
      subject: { type: 'limit', id: key },
      actor: 'engine:E3',
      payload: { limitKey: key, value: cap, observed },
      correlationId,
      causationId,
      idempotencyKey: `limit.breached:${proposalId}:${moment}`,
    });
  }
}

// --- Leituras de apoio ----------------------------------------------------------------------------------------------

async function lockProposal(tx: Queryable, id: string): Promise<StoredProposal | null> {
  const { rows } = await tx.query<ProposalSql>(
    `SELECT ${PROPOSAL_COLUMNS} FROM proposals p WHERE p.id = $1 FOR UPDATE`,
    [id],
  );
  return rows[0] ? toStored(rows[0]) : null;
}

async function runCorrelation(db: Queryable, runId: string): Promise<string | undefined> {
  const { rows } = await db.query<{ correlation_id: string }>(
    'SELECT correlation_id FROM workflow_runs WHERE id = $1',
    [runId],
  );
  return rows[0]?.correlation_id;
}

/** O fluxo inteiro da proposta (a execução do playbook que a pediu); uma proposta avulsa abre o seu. */
async function correlationOf(db: Queryable, proposal: StoredProposal): Promise<string> {
  return (proposal.runId ? await runCorrelation(db, proposal.runId) : undefined) ?? uuidv7();
}

/** A decisão que o dono viu no cartão: a do pedido. */
async function requestDecision(db: Queryable, proposalId: string): Promise<Decision | null> {
  const { rows } = await db.query<{
    decision: Decision['decision'];
    rule_ids: string[];
    reason: string;
    facts: Decision['facts'];
    failed: unknown;
  }>(
    `SELECT decision, rule_ids, reason, facts, failed FROM policy_decisions
      WHERE proposal_id = $1 AND moment = 'request'`,
    [proposalId],
  );
  const r = rows[0];
  if (!r) return null;
  const failed = failedFromJson(r.failed);
  return {
    decision: r.decision,
    ruleIds: r.rule_ids,
    reason: r.reason,
    facts: r.facts,
    ...(failed.length > 0 ? { failed } : {}),
  };
}

/** Quantas vezes este cartão já foi adiado: o Ledger é a verdade (INV-009). */
async function countDefers(db: Queryable, approvalId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM events
      WHERE type = 'approval.decided' AND subject_type = 'approval' AND subject_id = $1
        AND payload ->> 'decision' = 'defer'`,
    [approvalId],
  );
  return rows[0]?.n ?? 0;
}

/** Onde o cartão aparece: o Jarvis sempre; o WhatsApp só para a regra que pede (e quando ele existir, M4). */
const channelsOf = (terms: ApprovalTerms | undefined): ('whatsapp' | 'jarvis')[] =>
  terms?.push === 'whatsapp' ? ['whatsapp', 'jarvis'] : ['jarvis'];
