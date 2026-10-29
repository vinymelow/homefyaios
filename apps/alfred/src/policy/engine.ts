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
import {
  APPROVAL_ONLY_ACTIONS,
  ApproveAssetsPayload,
  ApproveCompetitorsPayload,
} from '@homefy/contracts/proposals';
import {
  ConflictError,
  DEFAULT_OPERATOR_TZ,
  ForbiddenError,
  InvariantError,
  NotFoundError,
  uuidv7,
  ValidationError,
} from '@homefy/core';
import { withTransaction, type Pool, type PoolClient, type Queryable } from '@homefy/db';
import {
  evaluate,
  judgeApproval,
  type ApprovalTerms,
  type Decision,
  type PolicyConfig,
} from '@homefy/policy';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { VideoProviderCatalog } from '../creatives/video-providers';
import type { ImageProviderCatalog } from '../page-assets/image-providers';
import { loadSnapshot, type FactsDeps, type StoredProposal } from './facts';
import { outcomeRetryEffect } from './outcome-effect';
import { ACTION_VIDEO, lockVideoBudget } from './video-facts';
import {
  failedJson,
  PROPOSAL_COLUMNS,
  requestDecision,
  toStored,
  type ProposalSql,
} from './stored';

/** As ações só de aprovação cujo efeito a própria API escreve: sem o efeito registrado, nada é aprovado (defeito de montagem). */
const EFFECT_ACTIONS: ReadonlySet<string> = new Set(['agent.apply_revision']);
/** Os efeitos que o motor traz consigo (M12): o cartão de um resultado terminal pede a repetição da execução ao ser aprovado. */
const DEFAULT_EFFECTS: Readonly<Record<string, ApprovalEffect>> = {
  'product.resolve_outcome': outcomeRetryEffect,
};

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
  /** Os provedores de vídeo (M5): sem eles o vídeo nunca é liberado (INV-011). */
  videoProviders?: VideoProviderCatalog;
  /** Os provedores de imagem (M5b): sem eles a imagem nunca é liberada (INV-011). */
  imageProviders?: ImageProviderCatalog;
  /** O fuso do dono (M5): o dia do teto diário de IA e vídeo. */
  ownerTimeZone?: string;
  /** O fuso da loja (M6): o dia do multiplicador sazonal do CPM e o de "mudanças de orçamento hoje". */
  storeTimeZone?: string;
  /** Os limites da escolha automática de concorrentes (T-1209; ADR-055 §1). Sem eles, a escolha nunca é automática (o dono decide). */
  competitorLimits?: { maxCompetitors: number; minAdDays: number };
  /** Os efeitos das ações só de aprovação que a própria API escreve (M11: `agent.apply_revision`). Sem efeito registrado, a ação é recusada. */
  effects?: Readonly<Record<string, ApprovalEffect>>;
}

/** O que o efeito de uma ação só de aprovação disse ao ser aprovado: valeu, ou a aprovação é anulada com a regra e o motivo. */
export type EffectResult =
  | { ok: true }
  | { ok: false; ruleId: string; reason: string; facts: Record<string, string | number | boolean> };

/**
 * O efeito de uma ação só de aprovação que é uma ESCRITA da própria API (M11: aplicar uma revisão de agente, ADR-049 §3). Roda dentro da
 * transação da resposta do dono, depois de a política conferir a aprovação de novo; se o efeito disser que não vale (um caso de regressão
 * voltaria a falhar), a aprovação é anulada como a da política (`voided`), com a regra e o motivo. `strongVia`: os canais em que aprovar
 * exige a passkey recente qualquer que seja o valor.
 */
export interface ApprovalEffect {
  readonly strongVia: readonly DecideInput['via'][];
  onApprove(
    tx: PoolClient,
    proposal: StoredProposal,
    input: { via: DecideInput['via'] },
  ): Promise<EffectResult>;
  onReject(
    tx: PoolClient,
    proposal: StoredProposal,
    input: { via: DecideInput['via'] },
  ): Promise<void>;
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
  /** Só no cartão dos concorrentes (D-20), ao aprovar: os números marcados (1, 2, …). Omitido = todos os listados. */
  selection?: readonly number[] | undefined;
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

export class PolicyEngine {
  readonly #pool: Pool;
  readonly #config: PolicyConfig;
  readonly #log: Logger;
  readonly #root: string | undefined;
  readonly #deferHours: number;
  readonly #strongAbove: number;
  readonly #clock: () => Date;
  readonly #loadFacts: typeof loadSnapshot;
  readonly #videoProviders: VideoProviderCatalog | undefined;
  readonly #imageProviders: ImageProviderCatalog | undefined;
  readonly #ownerTimeZone: string | undefined;
  readonly #storeTimeZone: string | undefined;
  readonly #competitorLimits: { maxCompetitors: number; minAdDays: number } | undefined;
  readonly #effects: Readonly<Record<string, ApprovalEffect>>;

  constructor(options: PolicyEngineOptions) {
    this.#pool = options.pool;
    this.#config = options.config;
    this.#log = options.logger ?? noopLogger;
    this.#root = options.root;
    this.#deferHours = options.deferHours ?? DEFAULT_DEFER_HOURS;
    this.#strongAbove = options.strongAboveCents ?? DEFAULT_STRONG_ABOVE_CENTS;
    this.#clock = options.clock ?? (() => new Date());
    this.#loadFacts = options.loadFacts ?? loadSnapshot;
    this.#videoProviders = options.videoProviders;
    this.#imageProviders = options.imageProviders;
    this.#ownerTimeZone = options.ownerTimeZone;
    this.#storeTimeZone = options.storeTimeZone;
    this.#competitorLimits = options.competitorLimits;
    // M12 (ADR-054 ponto 6): o cartão de um resultado terminal já nasce com o seu efeito (pedir a repetição da execução); quem monta o motor pode trocá-lo.
    this.#effects = { ...DEFAULT_EFFECTS, ...(options.effects ?? {}) };
  }

  /** A regra que decidiu pede aviso ao dono quando libera sozinha (`auto_notice`, M12; ADR-054 ponto 6). */
  autoNoticeFor(ruleId: string | undefined): boolean {
    return this.#config.rules.find((r) => r.id === ruleId)?.autoNotice ?? false;
  }

  /** O efeito de uma ação que a API escreve ao ser aprovada; uma ação que o exige e não o tem é defeito de montagem (nada é aplicado). */
  #effectOf(actionType: string): ApprovalEffect | null {
    const effect = this.#effects[actionType] ?? null;
    if (!effect && EFFECT_ACTIONS.has(actionType)) {
      throw new InvariantError(
        `a ação ${actionType} precisa do efeito registrado no motor de políticas`,
      );
    }
    return effect;
  }

  /** Aprovar exige a passkey recente: valor acima do limite (§11.2) ou ação cujo efeito a exige no canal (ADR-049 §3). */
  strongRequiredFor(
    actionType: string,
    moneyAtRiskCents: number,
    via: DecideInput['via'],
  ): boolean {
    return (
      moneyAtRiskCents > this.#strongAbove ||
      (this.#effects[actionType]?.strongVia.includes(via) ?? EFFECT_ACTIONS.has(actionType))
    );
  }

  /** Os fatos de agora (o instante, a raiz de `knowledge/`, os provedores de vídeo e o fuso do dono). */
  #deps(): FactsDeps {
    return {
      now: this.#clock(),
      root: this.#root,
      videoProviders: this.#videoProviders,
      imageProviders: this.#imageProviders,
      ownerTimeZone: this.#ownerTimeZone,
      storeTimeZone: this.#storeTimeZone,
      competitorLimits: this.#competitorLimits,
    };
  }

  /** A versão (hash) do conjunto de regras que decide: vai em cada `policy_decisions.policy_version`. */
  get policyVersion(): string {
    return this.#config.version;
  }

  /** Valor em risco acima do qual aprovar exige a confirmação forte. */
  get strongAboveCents(): number {
    return this.#strongAbove;
  }

  /** O fuso do dono: "o dia" dos números que o cartão mostra (o gasto de hoje). */
  get ownerTimeZone(): string {
    return this.#ownerTimeZone ?? DEFAULT_OPERATOR_TZ;
  }

  /** O instante agora, no relógio do motor (os testes o fixam). */
  now(): Date {
    return this.#clock();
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

      // O gasto de vídeo se decide em fila (T-507): quem lê a conta e grava a decisão de uma proposta de cada vez.
      if (proposal.actionType === ACTION_VIDEO) await lockVideoBudget(tx);
      const snapshot = await this.#loadFacts(tx, proposal, this.#deps());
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

    // A escolha só existe ao APROVAR o cartão dos concorrentes, e só entre os números que o cartão mostrou (D-20).
    const selection = this.#selectionOf(proposal, input);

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
      await this.#effectOf(proposal.actionType)?.onReject(tx, proposal, { via: input.via });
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
    const effect = this.#effectOf(proposal.actionType);
    if (effect?.strongVia.includes(input.via) && !input.strong) {
      throw new ForbiddenError(
        'auth.recent_passkey_required',
        'Aplicar uma lição pede a sua passkey (biometria).',
      );
    }
    const before = await requestDecision(tx, proposal.id);
    if (!before) {
      throw new InvariantError(
        `a proposta ${proposal.id} está no cartão mas não tem decisão de pedido`,
      );
    }
    if (proposal.actionType === ACTION_VIDEO) await lockVideoBudget(tx);
    const snapshot = await this.#loadFacts(tx, proposal, this.#deps());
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
      `UPDATE approvals SET decision = 'approve', decided_at = now(), decided_via = $2, note = $3, selection = $4::jsonb WHERE id = $1`,
      [
        row.approval_id,
        input.via,
        input.note || null,
        selection ? JSON.stringify(selection) : null,
      ],
    );
    await decided('approve');

    // A política deixou; o efeito (a escrita da própria API) ainda pode segurar a aprovação, com a regra e o motivo dele.
    const effected =
      judgement.valid && effect ? await effect.onApprove(tx, proposal, { via: input.via }) : null;
    if (judgement.valid && (effected === null || effected.ok)) {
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
    const held = effected && !effected.ok ? effected : null;
    const voided: Decision = held
      ? {
          decision: 'DENY',
          ruleIds: [held.ruleId],
          reason: held.reason,
          facts: { ...fresh.facts, ...held.facts },
        }
      : {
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
      payload: { proposalId: proposal.id, decision: 'DENY', ruleIds: voided.ruleIds },
      correlationId,
      idempotencyKey: `policy.decided:${proposal.id}:approval`,
    });
    await this.#emitLimitBreached(tx, proposal.id, fresh, correlationId, null, 'approval');
    this.#log.warn(
      { proposalId: proposal.id, shortCode: row.short_code, rules: voided.ruleIds },
      'aprovação anulada pela reavaliação da política',
    );
    return {
      outcome: 'voided',
      shortCode: row.short_code,
      proposalId: proposal.id,
      proposalStatus: 'denied',
      expiresAt: row.approval_expires_at,
      reason: voided.reason,
      ruleIds: voided.ruleIds,
    };
  }

  /**
   * A escolha do dono no cartão dos concorrentes (D-20) ou no dos ativos da página (M5b): números distintos, de 1 até a quantidade que o cartão
   * listou. Em qualquer outro cartão, ou ao rejeitar/adiar, uma escolha é recusada (não existe o que escolher). `null` = todos os listados.
   */
  #selectionOf(proposal: StoredProposal, input: DecideInput): number[] | null {
    if (input.selection === undefined) return null;
    const selectable =
      proposal.actionType === 'research.approve_competitors' ||
      proposal.actionType === 'page.approve_assets';
    if (!selectable || input.decision !== 'approve') {
      throw new ValidationError(
        'approval.selection_not_allowed',
        'Só dá para escolher ao aprovar o cartão dos concorrentes ou o das imagens da página.',
      );
    }
    let listed = 0;
    if (proposal.actionType === 'research.approve_competitors') {
      const payload = ApproveCompetitorsPayload.safeParse(proposal.payload);
      listed = payload.success ? payload.data.urls.length : 0;
    } else {
      const payload = ApproveAssetsPayload.safeParse(proposal.payload);
      listed = payload.success ? payload.data.assetIds.length : 0;
    }
    const unique = [...new Set(input.selection)].sort((a, b) => a - b);
    if (unique.length === 0 || unique.some((n) => n < 1 || n > listed)) {
      throw new ValidationError(
        'approval.selection_invalid',
        `Escolha números de 1 a ${listed}, os do cartão.`,
      );
    }
    return unique;
  }

  // --- 3. O prazo passou ---------------------------------------------------------------------------------------------

  /**
   * Vence as propostas que esperam o dono (`awaiting_approval`) ou a execução (`approved`) além do prazo: viram `expired` e
   * NADA acontece (§9.4, INV-011). Cada uma leva um `approval.expired`, que acorda o orquestrador. Idempotente e seguro com
   * várias instâncias (`SKIP LOCKED`). Devolve quantas venceram. Uma proposta `approved` cujo efeito é a própria aprovação
   * (`execution: 'approval'`, ADR-043) não espera execução nenhuma: não vence, senão o cartão decidido viraria "venceu sem resposta".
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
          WHERE (p.status = 'awaiting_approval'
                 OR (p.status = 'approved' AND NOT (p.action_type = ANY($2::text[]))))
            AND p.expires_at <= now()
          ORDER BY p.expires_at
          LIMIT $1
            FOR UPDATE OF p SKIP LOCKED`,
        [limit, [...APPROVAL_ONLY_ACTIONS]],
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
