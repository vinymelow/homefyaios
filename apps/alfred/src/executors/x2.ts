/**
 * O executor X2, anúncios (M6; ADR-047, IMPLEMENTATION.md §10.10): o ÚNICO código com a credencial de ESCRITA da Meta (INV-001). Cumpre
 * `ads.create_paused` (campanhas, conjuntos e anúncios do plano do A7, todos PAUSADOS), `ads.activate`, `ads.pause` e `ads.budget_change`,
 * sempre pelo mesmo laço do X1:
 *
 *   1. numa transação: `mark_proposal(executing)`, a ação nasce `started` (chave `x2:<proposalId>`), `action.started`;
 *   2. REAVALIA a política com os fatos de agora (`judgeExecution`, INV-002): se não vale, a ação termina `failed` e nada é escrito;
 *   3. relê o kill switch (nível 3: nada é escrito, INV-011);
 *   4. grava como desfazer (`actions.rollback`, INV-003) ANTES de cada escrita e o completa a cada entidade criada;
 *   5. escreve na Meta, uma ferramenta por chamada, sempre com `client_ref` (a mesma chave nunca cria duas vezes) e sempre PAUSADO na criação;
 *   6. espelha em `ad_entities` (status `paused`; o gatilho do banco recusa outra coisa) e, na MESMA transação da conclusão, emite o evento
 *      da entidade (`ad.created_paused`, `ad.activated`, `ad.paused`) e `action.succeeded`.
 *
 * Nada nasce ativo (INV-006): se a Meta devolve o recém-criado como outra coisa, o escritor lança `not_paused`, o X2 PAUSA o que nasceu e a
 * ação termina `failed`; se nem isso consegue, sobe o kill switch ao nível 3. Ativar é outra proposta, com política e cartão do dono; sem o
 * rótulo de IA confirmado o X2 RECUSA a ativação mesmo aprovada. Nada é apagado: o "desfazer" de uma criação é pausar, e de uma mudança é
 * repor o valor de antes.
 *
 * Duas famílias de falha, como no X1: a do TRABALHO (a Meta recusou, a política mudou, o plano deixou de valer) é uma `Refusal` e a ação
 * termina `failed` com o motivo em português; a de INFRAESTRUTURA (rede, o banco que piscou) sobe como erro e a fila tenta de novo, e a
 * varredura retoma a ação parada SEM escrever duas vezes (a retomada repete as mesmas chaves e a Meta devolve `created: false`).
 *
 * Tudo o que a Meta devolve é dado NÃO confiável (INV-004): nenhuma frase para o dono repete texto que veio dela.
 */
import { AdTestPlan } from '@homefy/contracts/agents';
import {
  ActivatePayload,
  BudgetChangePayload,
  CreatePausedPayload,
  PausePayload,
} from '@homefy/contracts/proposals';
import { getKillswitch, parseDbError, raiseKillswitch, type Pool } from '@homefy/db';
import {
  evaluate,
  judgeExecution,
  type Decision,
  type FactSnapshot,
  type PolicyConfig,
  type ReleasedBy,
} from '@homefy/policy';
import { z } from 'zod';
import { isMetaError, type MetaError } from '../connectors/meta/errors';
import type { AdsWriter } from '../connectors/meta/types';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import { loadSnapshot, type StoredProposal } from '../policy/facts';
import { requestDecision } from '../policy/stored';
import type { FailureCode } from './records';
import {
  correlationOf,
  countResume,
  findAction,
  findActionByProposal,
  findWork,
  finishFailed,
  finishSucceeded,
  loadProposal,
  recordRollback,
  startAction,
  wasApproved,
  X2_IDENTITY,
  type ActionRow,
  type Cause,
} from './store';
import {
  ACTION_ACTIVATE,
  ACTION_BUDGET_CHANGE,
  ACTION_CREATE_PAUSED,
  ACTION_PAUSE,
  X2_ACTIONS,
} from './x2-actions';

export const DEFAULT_STALE_SECONDS = 300;
export const DEFAULT_MAX_RESUMES = 3;

export type IgnoredReason =
  | 'not_found'
  | 'not_x2'
  | 'not_released'
  | 'already_done'
  | 'busy'
  | 'frozen'
  | 'expired'
  | 'denied';

export type Outcome =
  | { kind: 'ignored'; reason: IgnoredReason }
  | { kind: 'succeeded'; actionId: string }
  | { kind: 'failed'; actionId: string; code: FailureCode; message: string };

export interface X2Options {
  /** O pool do papel `executor_rw`. */
  pool: Pool;
  /** Escreve com o token de ESCRITA (só este processo o tem, INV-001). */
  writer: AdsWriter;
  policy: PolicyConfig;
  logger?: Logger;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
  /** O fuso da loja, para o multiplicador sazonal e o "hoje" das mudanças de orçamento. */
  storeTimeZone?: string;
  /** Uma ação `started` parada há mais que isto (pelo relógio do banco) é retomada. Padrão: 300 s. */
  staleSeconds?: number;
  /** Quantas retomadas uma ação aguenta antes de terminar `failed`. Padrão: 3. */
  maxResumes?: number;
  clock?: () => Date;
  /** Quem monta o retrato dos fatos; os testes trocam. */
  loadFacts?: typeof loadSnapshot;
}

/** Como desfazer o que o X2 fez (INV-003). Gravado ANTES de cada escrita e completado a cada entidade; nunca apaga (INV-006). */
const EntityRef = z.strictObject({
  level: z.enum(['campaign', 'adset', 'ad']),
  externalId: z.string().min(1),
});
export const X2Rollback = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('meta.pause_created'),
    accountExternalId: z.string().min(1),
    /** O que já foi criado (e nasceu pausado): desfazer é pausar cada um; nada se apaga. */
    entities: z.array(EntityRef),
  }),
  z.strictObject({
    kind: z.literal('meta.set_status'),
    accountExternalId: z.string().min(1),
    entity: EntityRef,
    previous: z.enum(['ACTIVE', 'PAUSED']),
  }),
  z.strictObject({
    kind: z.literal('meta.set_budget'),
    accountExternalId: z.string().min(1),
    entity: EntityRef,
    previousCents: z.number().int().min(0).safe(),
  }),
]);
export type X2Rollback = z.infer<typeof X2Rollback>;

/** Uma recusa do TRABALHO: a ação termina `failed` com este texto e não se repete sozinha. */
class Refusal extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode, message: string) {
    super(message);
    this.name = 'Refusal';
    this.code = code;
  }
}

interface Ctx {
  proposal: StoredProposal;
  action: ActionRow;
  cause: Cause;
  resume: boolean;
  releasedBy: ReleasedBy;
  /** O que a execução foi descobrindo (reavaliação, o que foi criado): vai para `actions.response`. */
  notes: Record<string, unknown>;
}

type Level = 'campaign' | 'adset' | 'ad';

interface Success {
  response: Record<string, unknown>;
  rollback: X2Rollback;
  externalRef: string;
  /** Os eventos de entidade a emitir na transação da conclusão. */
  events: {
    type: 'ad.created_paused' | 'ad.activated' | 'ad.paused';
    platform: 'meta';
    level: Level;
    externalId: string;
  }[];
}

const LEVEL_PT: Record<Level, string> = { campaign: 'campanha', adset: 'conjunto', ad: 'anúncio' };

const IGNORED_BY_TAG: Record<string, IgnoredReason> = {
  PROPOSAL_NOT_RELEASED: 'not_released',
  PROPOSAL_WITHOUT_ALLOW: 'not_released',
  PROPOSAL_WITHOUT_APPROVAL: 'not_released',
  PROPOSAL_EXPIRED: 'expired',
  PROPOSAL_DENIED: 'denied',
  KILLSWITCH_FROZEN: 'frozen',
};

export class X2Executor {
  readonly #pool: Pool;
  readonly #writer: AdsWriter;
  readonly #policy: PolicyConfig;
  readonly #log: Logger;
  readonly #root: string | undefined;
  readonly #storeTimeZone: string | undefined;
  readonly #staleSeconds: number;
  readonly #maxResumes: number;
  readonly #clock: () => Date;
  readonly #loadFacts: typeof loadSnapshot;

  constructor(options: X2Options) {
    this.#pool = options.pool;
    this.#writer = options.writer;
    this.#policy = options.policy;
    this.#log = options.logger ?? noopLogger;
    this.#root = options.root;
    this.#storeTimeZone = options.storeTimeZone;
    this.#staleSeconds = options.staleSeconds ?? DEFAULT_STALE_SECONDS;
    this.#maxResumes = options.maxResumes ?? DEFAULT_MAX_RESUMES;
    this.#clock = options.clock ?? (() => new Date());
    this.#loadFacts = options.loadFacts ?? loadSnapshot;
  }

  handles(actionType: string): boolean {
    return X2_ACTIONS.includes(actionType);
  }

  /** O que a varredura enfileira: propostas liberadas sem ação e ações paradas. */
  pending(limit: number): Promise<string[]> {
    return findWork(this.#pool, {
      actionTypes: X2_ACTIONS,
      staleSeconds: this.#staleSeconds,
      limit,
    });
  }

  /** Cumpre uma proposta liberada. Idempotente e seguro com várias chamadas ao mesmo tempo (trava por proposta + `mark_proposal`). */
  async run(proposalId: string, eventId: string | null = null): Promise<Outcome> {
    const lock = await this.#lock(proposalId);
    if (!lock) return { kind: 'ignored', reason: 'busy' };
    try {
      return await this.#run(proposalId, eventId);
    } finally {
      await lock.release();
    }
  }

  // --- Entrada --------------------------------------------------------------------------------------------------------

  async #lock(proposalId: string): Promise<{ release(): Promise<void> } | null> {
    const key = `x2:${proposalId}`;
    const client = await this.#pool.connect();
    try {
      const { rows } = await client.query<{ ok: boolean }>(
        'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok',
        [key],
      );
      if (rows[0]?.ok !== true) {
        client.release();
        return null;
      }
    } catch (error) {
      client.release(true);
      throw error;
    }
    return {
      release: async () => {
        try {
          await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key]);
          client.release();
        } catch {
          client.release(true);
        }
      },
    };
  }

  async #run(proposalId: string, eventId: string | null): Promise<Outcome> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal) return { kind: 'ignored', reason: 'not_found' };
    if (!this.handles(proposal.actionType)) return { kind: 'ignored', reason: 'not_x2' };
    const existing = await findActionByProposal(this.#pool, proposalId);
    const cause: Cause = {
      correlationId: await correlationOf(this.#pool, proposal),
      causationId: eventId,
    };

    if (proposal.status === 'executing') {
      if (!existing || existing.status !== 'started') return { kind: 'ignored', reason: 'busy' };
      if (existing.ageSeconds < this.#staleSeconds) return { kind: 'ignored', reason: 'busy' };
      return this.#resume(proposal, existing, cause);
    }
    if (['executed', 'failed', 'rolled_back'].includes(proposal.status)) {
      return { kind: 'ignored', reason: 'already_done' };
    }
    if (proposal.status !== 'allowed' && proposal.status !== 'approved') {
      return { kind: 'ignored', reason: 'not_released' };
    }

    const releasedBy: ReleasedBy = proposal.status === 'approved' ? 'approved' : 'allowed';
    let actionId: string;
    try {
      actionId = await startAction(this.#pool, {
        proposal,
        cause,
        identity: X2_IDENTITY,
        request: {
          actionType: proposal.actionType,
          proposalId: proposal.id,
          releasedBy,
          target: proposal.target,
          payload: proposal.payload,
        },
      });
    } catch (error) {
      // O banco é quem diz se a proposta pode executar (INV-002). Nada disso é falha do trabalho, e nenhuma ação nasceu.
      const reason = IGNORED_BY_TAG[parseDbError(error).tag ?? ''];
      if (reason) return { kind: 'ignored', reason };
      throw error;
    }
    const action = (await findAction(this.#pool, actionId)) as ActionRow;
    return this.#execute({ proposal, action, cause, resume: false, releasedBy, notes: {} });
  }

  async #resume(proposal: StoredProposal, action: ActionRow, cause: Cause): Promise<Outcome> {
    const resumes = await countResume(this.#pool, action.id);
    const ctx: Ctx = {
      proposal,
      action,
      cause,
      resume: true,
      releasedBy: (await wasApproved(this.#pool, proposal.id)) ? 'approved' : 'allowed',
      notes: { resumes },
    };
    this.#log.warn(
      { proposalId: proposal.id, actionId: action.id, retomada: resumes },
      'ação de anúncio parada: retomando de onde ficou',
    );
    if (resumes > this.#maxResumes) {
      return this.#fail(
        ctx,
        new Refusal(
          'stuck',
          `A execução travou ${resumes - 1} vezes no mesmo ponto e foi encerrada. Confira a conta de anúncios na Meta: o que já nasceu está pausado.`,
        ),
      );
    }
    return this.#execute(ctx);
  }

  // --- O laço ----------------------------------------------------------------------------------------------------------

  async #execute(ctx: Ctx): Promise<Outcome> {
    const { proposal, action, cause } = ctx;
    let done: Success;
    try {
      switch (proposal.actionType) {
        case ACTION_CREATE_PAUSED:
          done = await this.#createPaused(ctx);
          break;
        case ACTION_ACTIVATE:
        case ACTION_PAUSE:
          done = await this.#setStatus(ctx);
          break;
        case ACTION_BUDGET_CHANGE:
          done = await this.#changeBudget(ctx);
          break;
        default:
          throw new Refusal('bad_proposal', 'Este tipo de ação de anúncio não é cumprido pelo X2.');
      }
    } catch (error) {
      if (error instanceof Refusal) return this.#fail(ctx, error);
      throw error; // infraestrutura: a fila tenta de novo, e a varredura retoma a ação se ela ficar parada
    }
    await finishSucceeded(this.#pool, {
      actionId: action.id,
      proposalId: proposal.id,
      cause,
      identity: X2_IDENTITY,
      response: { ...ctx.notes, ...done.response },
      rollback: done.rollback,
      externalRef: done.externalRef,
      inside: async (tx) => {
        for (const event of done.events) {
          const { rows } = await tx.query<{ id: string }>(
            `SELECT id FROM ad_entities WHERE platform = $1 AND external_id = $2`,
            [event.platform, event.externalId],
          );
          const entityId = rows[0]?.id;
          if (!entityId) continue; // não espelhada ainda (a ingestão a trará): o Ledger não inventa um assunto
          await emit(tx, {
            type: event.type,
            subject: { type: 'ad_entity', id: entityId },
            actor: X2_IDENTITY.actor,
            payload: { platform: event.platform, externalId: event.externalId, level: event.level },
            correlationId: cause.correlationId,
            causationId: cause.causationId,
            idempotencyKey: `${event.type}:${action.id}:${event.externalId}`,
          });
        }
      },
    });
    this.#log.info(
      { proposalId: proposal.id, actionId: action.id, action: proposal.actionType },
      'ação de anúncio concluída na Meta',
    );
    return { kind: 'succeeded', actionId: action.id };
  }

  async #fail(ctx: Ctx, refusal: Refusal): Promise<Outcome> {
    const { proposal, action, cause } = ctx;
    const concluded = await finishFailed(this.#pool, {
      actionId: action.id,
      proposalId: proposal.id,
      cause,
      identity: X2_IDENTITY,
      message: refusal.message,
      response: { ...ctx.notes, failure: { code: refusal.code, message: refusal.message } },
    });
    this.#log.warn(
      { proposalId: proposal.id, actionId: action.id, motivo: refusal.code },
      'ação de anúncio terminou sem escrever o que foi pedido',
    );
    return concluded
      ? { kind: 'failed', actionId: action.id, code: refusal.code, message: refusal.message }
      : { kind: 'ignored', reason: 'already_done' };
  }

  // --- Criar o rascunho pausado ------------------------------------------------------------------------------------------

  async #createPaused(ctx: Ctx): Promise<Success> {
    const { proposal } = ctx;
    const payload = CreatePausedPayload.safeParse(proposal.payload);
    const productId = proposal.target.productId;
    if (!payload.success || typeof productId !== 'string') {
      throw new Refusal(
        'bad_proposal',
        'A proposta não tem alvo ou plano legível; nada foi criado.',
      );
    }
    const artifact = await this.#pool.query<{ content: unknown }>(
      `SELECT content FROM artifacts WHERE id = $1 AND kind = 'ad_plan' AND product_id = $2`,
      [payload.data.planArtifactId, productId],
    );
    const parsed = AdTestPlan.safeParse(artifact.rows[0]?.content);
    if (!parsed.success) {
      throw new Refusal(
        'plan_invalid',
        'O plano desta proposta não existe mais ou não bate com o contrato; nada foi criado.',
      );
    }
    const plan = parsed.data;

    const account = await this.#pool.query<{ id: string; ingestible: boolean; state: string }>(
      `SELECT id, ingestible, state FROM ad_accounts WHERE platform = 'meta' AND external_id = $1`,
      [payload.data.accountExternalId],
    );
    const accountRow = account.rows[0];
    if (!accountRow || !accountRow.ingestible || accountRow.state !== 'active') {
      throw new Refusal(
        'account_missing',
        'A conta de anúncios não está pronta (não existe, não está ativa ou não é em dólar); nada foi criado.',
      );
    }

    await this.#reevaluate(ctx);
    await this.#assertNotFrozen();

    const accountId = payload.data.accountExternalId;
    const ref = (kind: string, key: string): string => `${proposal.id}:${kind}:${key}`;
    const created: { level: Level; externalId: string }[] = [];
    const events: Success['events'] = [];
    const remember = async (
      level: Level,
      externalId: string,
      row: { name: string; parent: string | null; creativeId?: string; dailyBudgetCents?: number },
    ): Promise<void> => {
      created.push({ level, externalId });
      // O caminho de volta ANTES do próximo passo: uma queda aqui ainda deixa o que nasceu listado (INV-003).
      await recordRollback(this.#pool, ctx.action.id, this.#pauseRecord(accountId, created));
      await this.#mirror({
        accountRowId: accountRow.id,
        proposalId: proposal.id,
        productId,
        level,
        externalId,
        parentExternalId: row.parent,
        name: row.name,
        creativeId: row.creativeId ?? null,
        dailyBudgetCents: row.dailyBudgetCents ?? null,
      });
      events.push({ type: 'ad.created_paused', platform: 'meta', level, externalId });
    };

    const campaigns = new Map<'testing' | 'scaling', string>();
    for (const kind of ['testing', 'scaling'] as const) {
      const spec = plan.campaign_structure[kind];
      const result = await this.#perform(ctx, () =>
        this.#writer.createCampaign({
          accountExternalId: accountId,
          clientRef: ref('campaign', kind),
          name: spec.name,
          objective: spec.objective,
          budgetMode: spec.budget_mode,
        }),
      );
      campaigns.set(kind, result.externalId);
      await remember('campaign', result.externalId, { name: spec.name, parent: null });
    }
    const testingId = campaigns.get('testing') as string;

    for (const set of plan.ad_sets) {
      const adset = await this.#perform(ctx, () =>
        this.#writer.createAdSet({
          accountExternalId: accountId,
          clientRef: ref('adset', set.concept_id),
          campaignExternalId: testingId,
          name: set.name,
          dailyBudgetCents: set.daily_budget_cents,
          start: new Date(set.start).toISOString(),
          end: new Date(set.end).toISOString(),
        }),
      );
      await remember('adset', adset.externalId, {
        name: set.name,
        parent: testingId,
        dailyBudgetCents: set.daily_budget_cents,
      });
      for (const ad of set.ads) {
        const made = await this.#perform(ctx, () =>
          this.#writer.createAd({
            accountExternalId: accountId,
            clientRef: ref('ad', ad.creative_ref),
            adSetExternalId: adset.externalId,
            name: ad.name,
            creativeRef: ad.creative_ref,
            aiLabel: ad.ai_label,
          }),
        );
        await remember('ad', made.externalId, {
          name: ad.name,
          parent: adset.externalId,
          creativeId: ad.creative_ref,
        });
      }
    }

    const counts = {
      campaign: created.filter((c) => c.level === 'campaign').length,
      adset: created.filter((c) => c.level === 'adset').length,
      ad: created.filter((c) => c.level === 'ad').length,
    };
    return {
      response: {
        createdPaused: counts,
        entities: created,
        planArtifactId: payload.data.planArtifactId,
      },
      rollback: this.#pauseRecord(accountId, created),
      externalRef: testingId,
      events,
    };
  }

  #pauseRecord(
    accountExternalId: string,
    entities: readonly { level: Level; externalId: string }[],
  ): X2Rollback {
    return { kind: 'meta.pause_created', accountExternalId, entities: [...entities] };
  }

  /** Espelha a entidade recém-criada (sempre `paused`: o gatilho do banco recusa outra coisa). Se a ingestão já a espelhou, não duplica. */
  async #mirror(row: {
    accountRowId: string;
    proposalId: string;
    productId: string;
    level: Level;
    externalId: string;
    parentExternalId: string | null;
    name: string;
    creativeId: string | null;
    dailyBudgetCents: number | null;
  }): Promise<void> {
    await this.#pool.query(
      `INSERT INTO ad_entities
         (id, account_id, platform, level, external_id, parent_id, product_id, creative_id, proposal_id, name, status, daily_budget_cents)
       VALUES (gen_random_uuid(), $1, 'meta', $2, $3,
               (SELECT id FROM ad_entities WHERE platform = 'meta' AND external_id = $4),
               $5, $6, $7, $8, 'paused', $9)
       ON CONFLICT (platform, external_id) DO NOTHING`,
      [
        row.accountRowId,
        row.level,
        row.externalId,
        row.parentExternalId,
        row.productId,
        row.creativeId,
        row.proposalId,
        row.name,
        row.dailyBudgetCents,
      ],
    );
  }

  // --- Ativar, pausar ----------------------------------------------------------------------------------------------------

  async #setStatus(ctx: Ctx): Promise<Success> {
    const { proposal } = ctx;
    const activating = proposal.actionType === ACTION_ACTIVATE;
    const payload = activating
      ? ActivatePayload.safeParse(proposal.payload)
      : PausePayload.safeParse(proposal.payload);
    if (!payload.success) {
      throw new Refusal('bad_proposal', 'A proposta não tem o conteúdo legível; nada foi mudado.');
    }
    const entity = await this.#entity(proposal);
    const want = activating ? 'ACTIVE' : 'PAUSED';
    const wantStatus = activating ? 'active' : 'paused';

    if (activating && !(payload.data as { aiLabelConfirmed: boolean }).aiLabelConfirmed) {
      throw new Refusal(
        'ai_label_missing',
        'O rótulo de IA do criativo não está confirmado (P2): sem ele o anúncio não é ativado. Nada foi mudado.',
      );
    }
    // Já está como pedido (retomada depois da escrita, ou alguém fez à mão): não há o que escrever.
    const already = entity.status === wantStatus;
    if (!already) {
      if (entity.status !== (activating ? 'paused' : 'active')) {
        throw new Refusal(
          'state_mismatch',
          `O ${LEVEL_PT[entity.level]} está em outro estado do que a proposta supõe. Proponha de novo; nada foi mudado.`,
        );
      }
      await this.#reevaluate(ctx);
      // Pausar só reduz risco: vale também com o kill switch no nível 2 (a política decide); só o 3 congela tudo.
      await this.#assertNotFrozen();
      const record: X2Rollback = {
        kind: 'meta.set_status',
        accountExternalId: entity.accountExternalId,
        entity: { level: entity.level, externalId: entity.externalId },
        previous: activating ? 'PAUSED' : 'ACTIVE',
      };
      await recordRollback(this.#pool, ctx.action.id, record);
      await this.#perform(ctx, () =>
        this.#writer.setStatus({
          accountExternalId: entity.accountExternalId,
          clientRef: `${proposal.id}:status`,
          externalId: entity.externalId,
          status: want,
        }),
      );
      await this.#pool.query(`UPDATE ad_entities SET status = $2 WHERE id = $1`, [
        entity.id,
        wantStatus,
      ]);
    } else {
      ctx.notes.noop = true;
    }
    return {
      response: { entity: entity.externalId, status: wantStatus, noop: already },
      rollback: {
        kind: 'meta.set_status',
        accountExternalId: entity.accountExternalId,
        entity: { level: entity.level, externalId: entity.externalId },
        previous: activating ? 'PAUSED' : 'ACTIVE',
      },
      externalRef: entity.externalId,
      events: [
        {
          type: activating ? 'ad.activated' : 'ad.paused',
          platform: 'meta',
          level: entity.level,
          externalId: entity.externalId,
        },
      ],
    };
  }

  // --- Orçamento -----------------------------------------------------------------------------------------------------------

  async #changeBudget(ctx: Ctx): Promise<Success> {
    const { proposal } = ctx;
    const payload = BudgetChangePayload.safeParse(proposal.payload);
    if (!payload.success) {
      throw new Refusal('bad_proposal', 'A proposta não tem o orçamento legível; nada foi mudado.');
    }
    const { fromCents, toCents } = payload.data;
    const entity = await this.#entity(proposal);
    if (entity.level === 'ad') {
      throw new Refusal('bad_proposal', 'Um anúncio não tem orçamento próprio; nada foi mudado.');
    }
    const recorded = ctx.action.rollback ? X2Rollback.safeParse(ctx.action.rollback) : null;
    const written = entity.dailyBudgetCents === toCents;
    if (!written) {
      if (entity.dailyBudgetCents !== fromCents) {
        throw new Refusal(
          'drift',
          'O orçamento do conjunto mudou depois que a proposta foi criada. Proponha de novo com o valor de agora; nada foi mudado.',
        );
      }
      await this.#reevaluate(ctx);
      await this.#assertNotFrozen();
      await recordRollback(this.#pool, ctx.action.id, {
        kind: 'meta.set_budget',
        accountExternalId: entity.accountExternalId,
        entity: { level: entity.level, externalId: entity.externalId },
        previousCents: fromCents,
      } satisfies X2Rollback);
      await this.#perform(ctx, () =>
        this.#writer.setDailyBudget({
          accountExternalId: entity.accountExternalId,
          clientRef: `${proposal.id}:budget`,
          externalId: entity.externalId,
          dailyBudgetCents: toCents,
        }),
      );
      await this.#pool.query(`UPDATE ad_entities SET daily_budget_cents = $2 WHERE id = $1`, [
        entity.id,
        toCents,
      ]);
    } else if (!recorded?.success) {
      ctx.notes.noop = true;
    }
    return {
      response: { entity: entity.externalId, fromCents, toCents, noop: ctx.notes.noop === true },
      rollback: {
        kind: 'meta.set_budget',
        accountExternalId: entity.accountExternalId,
        entity: { level: entity.level, externalId: entity.externalId },
        previousCents: fromCents,
      },
      externalRef: entity.externalId,
      events: [],
    };
  }

  // --- Apoio -----------------------------------------------------------------------------------------------------------------

  async #entity(proposal: StoredProposal): Promise<{
    id: string;
    level: Level;
    externalId: string;
    status: string;
    dailyBudgetCents: number | null;
    accountExternalId: string;
  }> {
    const { platform, level, externalId } = proposal.target;
    const { rows } = await this.#pool.query<{
      id: string;
      level: Level;
      external_id: string;
      status: string;
      daily_budget_cents: string | null;
      account_external_id: string;
    }>(
      `SELECT e.id, e.level, e.external_id, e.status, e.daily_budget_cents::text AS daily_budget_cents,
              a.external_id AS account_external_id
         FROM ad_entities e JOIN ad_accounts a ON a.id = e.account_id
        WHERE e.platform = $1 AND e.level = $2 AND e.external_id = $3`,
      [platform, level, externalId],
    );
    const row = rows[0];
    if (!row) {
      throw new Refusal(
        'entity_missing',
        'O anúncio desta proposta não existe no Alfred (a ingestão ainda não o viu, ou é de outra conta); nada foi mudado.',
      );
    }
    return {
      id: row.id,
      level: row.level,
      externalId: row.external_id,
      status: row.status,
      dailyBudgetCents: row.daily_budget_cents === null ? null : Number(row.daily_budget_cents),
      accountExternalId: row.account_external_id,
    };
  }

  /**
   * Uma chamada de escrita à Meta. Recusa de negócio e estado inesperado viram `Refusal`; erro de rede ou indisponibilidade (retentável)
   * sobe e a fila tenta de novo. Se a Meta devolve o que acabou de criar fora de pausado, o X2 pausa na hora (INV-006).
   */
  async #perform<T>(ctx: Ctx, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!isMetaError(error)) throw error;
      if (error.reason === 'not_paused') {
        await this.#pauseNow(ctx, error);
        throw new Refusal(
          'not_paused',
          'A Meta devolveu o que acabou de ser criado fora do estado pausado. Pausei na hora; nada foi ligado. Confira a conta de anúncios.',
        );
      }
      if (error.reason === 'tool_drift' || error.reason === 'lock_unverified') {
        throw new Refusal(
          'meta_error',
          'A ferramenta da Meta mudou ou ainda não foi conferida: as escritas de anúncio ficam desligadas até alguém olhar. Nada novo foi criado.',
        );
      }
      if (error.reason === 'rejected' || error.reason === 'bad_request') {
        throw new Refusal('meta_refused', 'A Meta recusou o pedido. Nada novo foi criado ativo.');
      }
      if (error.retryable) throw error;
      throw new Refusal(
        'meta_error',
        `A Meta não aceitou o pedido (${error.code}). Nada foi ligado.`,
      );
    }
  }

  /** O que a Meta devolveu ativo é pausado na hora; se nem isso dá, o kill switch sobe ao nível 3 (reduzir risco é permitido ao executor). */
  async #pauseNow(ctx: Ctx, error: MetaError): Promise<void> {
    const externalId = (error.details as { externalId?: unknown } | undefined)?.externalId;
    const accountRow = await this.#pool.query<{ external_id: string }>(
      `SELECT a.external_id FROM ad_accounts a WHERE a.platform = 'meta' AND a.ingestible LIMIT 1`,
    );
    const accountExternalId = accountRow.rows[0]?.external_id;
    try {
      if (typeof externalId !== 'string' || !accountExternalId) throw new Error('sem o que pausar');
      await this.#writer.setStatus({
        accountExternalId,
        clientRef: `${ctx.proposal.id}:emergency:${externalId}`,
        externalId,
        status: 'PAUSED',
      });
    } catch (pauseError) {
      this.#log.error({ err: pauseError }, 'não consegui pausar o que a Meta devolveu ativo');
      try {
        await raiseKillswitch(this.#pool, {
          level: 3,
          reason: 'X2: a Meta devolveu um anúncio novo ativo e a pausa automática falhou',
          actor: X2_IDENTITY.actor,
          correlationId: ctx.cause.correlationId,
        });
      } catch (freezeError) {
        this.#log.error({ err: freezeError }, 'nem o kill switch subiu');
      }
    }
  }

  /**
   * INV-002: a política roda DE NOVO no instante da execução, com os fatos de agora. Liberada pela política, ela precisa continuar
   * liberando; aprovada pelo dono, nenhuma condição nova pode ter passado a falhar.
   */
  async #reevaluate(ctx: Ctx): Promise<void> {
    const { proposal } = ctx;
    const loaded = await this.#loadFacts(this.#pool, proposal, {
      now: this.#clock(),
      root: this.#root,
      storeTimeZone: this.#storeTimeZone,
    });
    const snapshot: FactSnapshot = loaded;
    const fresh: Decision = evaluate(
      {
        actionType: proposal.actionType,
        risk: proposal.risk,
        moneyAtRiskCents: proposal.moneyAtRiskCents,
      },
      snapshot,
      this.#policy,
    );
    const atRequest = await requestDecision(this.#pool, proposal.id);
    if (ctx.releasedBy === 'approved' && !atRequest) {
      throw new Refusal(
        'policy_changed',
        'A proposta foi aprovada, mas a decisão do pedido não está registrada; por segurança, nada foi escrito.',
      );
    }
    const judgement = judgeExecution(ctx.releasedBy, atRequest ?? fresh, fresh);
    ctx.notes.reevaluation = {
      decision: fresh.decision,
      ruleIds: judgement.ruleIds,
      policyVersion: this.#policy.version,
      valid: judgement.valid,
    };
    if (!judgement.valid) {
      throw new Refusal('policy_changed', `${judgement.reason} Nada foi escrito na Meta.`);
    }
  }

  /** Imediatamente antes de agir, o kill switch é lido de novo (§14.3): nível 3 não escreve (INV-011). */
  async #assertNotFrozen(): Promise<void> {
    const { level } = await getKillswitch(this.#pool);
    if (level >= 3) {
      throw new Refusal(
        'killswitch',
        'O kill switch está no nível 3 (congelado): nada foi escrito na Meta. Depois de liberá-lo, o Alfred precisa propor de novo.',
      );
    }
  }
}

/** Para os testes e a retomada: lê um registro de desfazer, ou `null` se não bate. */
export function parseX2Rollback(value: unknown): X2Rollback | null {
  const parsed = X2Rollback.safeParse(value);
  return parsed.success ? parsed.data : null;
}
