/**
 * O executor X5, vídeo (M5; ADR-041 ponto 4, IMPLEMENTATION.md §10.6): o ÚNICO código com a credencial que COBRA do provedor de vídeo
 * e do armazenamento (INV-001). Cumpre `video.generate`, um vídeo por proposta, pelo mesmo laço do X1 (ADR-036) com três diferenças:
 *
 *   1. É ASSÍNCRONO. A geração leva minutos: o X5 envia, volta depois (um job `executor.x5` com atraso) para consultar, e só então
 *      baixa, confere e guarda. Cada passada é uma `run()` idempotente que lê o estado gravado em `creatives` e avança UM passo.
 *   2. Grava o estado ANTES de cada efeito, e não paga duas vezes por dúvida (G-113). Antes de chamar `submit` o vídeo vai a
 *      `generating` com `provider_state = submitting`, o instante e a referência única do cliente (`client_ref`). Se o processo cair
 *      entre o aceite do provedor e o registro do id do job, a retomada PROCURA o job pela referência (`lookup`, onde o provedor sabe);
 *      onde ele não sabe, o vídeo termina `failed` com `submission_unknown` e o dono é avisado, SEM reenviar sozinho.
 *   3. O custo entra no livro (`cost_ledger`) assim que o provedor diz que terminou, ANTES do download: um download que falha depois
 *      continua contado (dinheiro gasto é dinheiro gasto, INV-010).
 *
 * O laço de uma passada:
 *   a. numa transação: `mark_proposal(executing)`, a ação nasce `started` (chave `x5:<proposalId>`), `action.started`;
 *   b. sob a trava `x5:budget`, numa transação só: reavalia a política com os fatos de AGORA (`judgeExecution`, INV-002; a conta do dia
 *      e do produto soma o que está em voo), relê o kill switch e passa o vídeo a `generating`. Dois vídeos que chegam juntos não passam,
 *      cada um, por um teto que juntos estouram;
 *   c. `submit` ao provedor; depois, a cada passada, `poll` até `succeeded`, `failed` ou o prazo (`X5_MAX_WAIT_MINUTES`);
 *   d. `fetch` com tamanho máximo, `sha256`, sonda do MP4 (código puro), `put` no armazenamento e `head` para conferir o tamanho;
 *   e. numa transação: o vídeo vai a `generated`, a ação termina `succeeded` com `rollback` `creative.discard`, a proposta vira
 *      `executed` e saem `action.succeeded` e `creative.ready`.
 *
 * Duas famílias de falha, como no X1. A do TRABALHO (o provedor recusou, o arquivo não é MP4, a política mudou) é uma `Refusal`: a
 * ação e o vídeo terminam `failed` com o motivo em português e não se repetem sozinhos. A de INFRAESTRUTURA (o provedor fora do ar,
 * o banco que piscou) sobe como erro: a fila tenta de novo, e a varredura retoma o vídeo se ele ficar parado.
 *
 * Tudo o que o provedor devolve (ids, textos, URLs, o próprio vídeo) é conteúdo NÃO confiável (INV-004): nenhuma mensagem para o
 * dono repete o que veio dele. O arquivo nunca é apagado (INV-006).
 */
import {
  GENERATED_PRODUCTION_MODES,
  microsToCentsCeil,
  type CreativeFailureCode,
  type VideoProviderId,
} from '@homefy/contracts';
import { CreativeScript } from '@homefy/contracts/agents';
import { VideoGeneratePayload } from '@homefy/contracts/proposals';
import { getKillswitch, parseDbError, type Pool, type Queryable } from '@homefy/db';
import {
  evaluate,
  judgeExecution,
  type Decision,
  type FactSnapshot,
  type PolicyConfig,
  type ReleasedBy,
} from '@homefy/policy';
import { formatMicros } from '../channels/format';
import type { VideoProviderCatalog } from '../creatives/video-providers';
import { isVideoProviderError, type VideoProviderError } from '../connectors/video/errors';
import { secondsFit } from '../connectors/video/pricing';
import { buildDreaminaPrompt } from '../connectors/video/dreamina/prompt';
import { buildVideoPrompt } from '../connectors/video/prompt';
import type { VideoJob, VideoProvider } from '../connectors/video/types';
import { isMediaKey, mediaKey, mediaUriOf, sha256Hex } from '../connectors/storage/key';
import { isMediaStoreError } from '../connectors/storage/errors';
import type { MediaWriter } from '../connectors/storage/types';
import {
  UnavailableFrameInspector,
  unknownFindings,
  type FrameInspector,
  type VisualFindings,
} from '../creatives/frame-inspector';
import { Mp4Error, probeMp4, type Mp4Info } from '../creatives/mp4';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import { loadSnapshot, type StoredProposal } from '../policy/facts';
import { requestDecision } from '../policy/stored';
import { ACTION_VIDEO } from '../policy/video-facts';
import type { X5Settings } from './config';
import {
  correlationOf,
  finishFailed,
  finishSucceeded,
  findAction,
  findActionByProposal,
  loadProposal,
  recordRollback,
  startAction,
  wasApproved,
  X5_IDENTITY,
  type ActionRow,
  type Cause,
} from './store';
import {
  beginGeneration,
  bumpResumes,
  findX5Work,
  heartbeat,
  loadCreative,
  loadCreativeByProposal,
  markFailed,
  markGenerated,
  markSubmitted,
  mergeResponse,
  productReferenceImages,
  recordProviderSuccess,
  withBudgetLock,
  type CreativeRow,
  type Pending,
} from './x5-store';

export { ACTION_VIDEO };

export type X5IgnoredReason =
  | 'not_found'
  | 'not_x5'
  | 'not_released'
  | 'already_done'
  | 'busy'
  | 'frozen'
  | 'expired'
  | 'denied'
  | 'cancelled';

export type X5Outcome =
  | { kind: 'ignored'; reason: X5IgnoredReason }
  /** Ainda não terminou: volte a olhar daqui a `seconds`. */
  | { kind: 'waiting'; seconds: number }
  | { kind: 'succeeded'; actionId: string }
  | { kind: 'failed'; actionId: string; code: CreativeFailureCode; message: string };

/** Por que esta passada começou: o aviso de uma decisão, a consulta agendada, ou a varredura que achou o vídeo parado. */
export type X5Trigger = 'event' | 'poll' | 'resume';

export interface X5Options {
  /** O pool do papel `executor_rw`. */
  pool: Pool;
  /** O provedor que gera (`VIDEO_PROVIDER`); `null`: sem provedor configurado, o X5 não gera nada (INV-011). */
  provider: VideoProvider | null;
  /**
   * Os OUTROS provedores ligados no mesmo executor (`VIDEO_PROVIDER=kling,dreamina`; ADR-050). Cada vídeo vai ao provedor que a proposta
   * pediu; um provedor que não está aqui recusa o vídeo sem gastar.
   */
  providers?: readonly VideoProvider[];
  /** Os provedores configurados (licença, preço, durações): a política e o X5 leem o mesmo arquivo. */
  catalog: VideoProviderCatalog;
  /** O armazenamento do vídeo, com a credencial de ESCRITA (só este processo a tem, INV-001); `null` quando não há provedor. */
  media: MediaWriter | null;
  /**
   * Quem olha o que o vídeo mostra, com os bytes na mão (M5, ADR-041 ponto 7): o falso lê o manifesto do provedor falso; sem inspetor
   * de verdade (portão do dono), o padrão não vê nada e o vídeo vai ao dono. O motor de criativos JULGA o resultado; o X5 não.
   */
  inspector?: FrameInspector;
  policy: PolicyConfig;
  settings: X5Settings;
  logger?: Logger;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
  /** O fuso do dono: o dia do teto diário de IA e vídeo. */
  ownerTimeZone?: string;
  clock?: () => Date;
  /** Quem monta o retrato dos fatos; os testes trocam. */
  loadFacts?: typeof loadSnapshot;
}

/** Uma recusa do TRABALHO: a ação e o vídeo terminam `failed` com este texto e não se repetem sozinhos. */
class Refusal extends Error {
  readonly code: CreativeFailureCode;
  readonly providerFailed: boolean;

  constructor(
    code: CreativeFailureCode,
    message: string,
    options: { providerFailed?: boolean } = {},
  ) {
    super(message);
    this.name = 'Refusal';
    this.code = code;
    this.providerFailed = options.providerFailed ?? false;
  }
}

interface Ctx {
  proposal: StoredProposal;
  action: ActionRow;
  cause: Cause;
  releasedBy: ReleasedBy;
  trigger: X5Trigger;
  /** Esta passada acabou de passar o vídeo a "enviando": nenhuma tentativa anterior de envio existe. */
  fresh: boolean;
  /** O que a execução foi descobrindo (reavaliação, envio, custo, arquivo): vai para `actions.response`. */
  notes: Record<string, unknown>;
}

/** O que o banco diz com `mark_proposal` e a inserção da ação: nada disso é falha do trabalho, e nenhuma ação nasce. */
const IGNORED_BY_TAG: Record<string, X5IgnoredReason> = {
  PROPOSAL_NOT_RELEASED: 'not_released',
  PROPOSAL_WITHOUT_ALLOW: 'not_released',
  PROPOSAL_WITHOUT_APPROVAL: 'not_released',
  PROPOSAL_EXPIRED: 'expired',
  PROPOSAL_DENIED: 'denied',
  KILLSWITCH_FROZEN: 'frozen',
};

const PROVIDER_NAME: Record<string, string> = {
  kling: 'Kling',
  veo: 'Veo',
  dreamina: 'Dreamina',
  fake: 'o provedor falso',
};
const nameOf = (provider: string): string => PROVIDER_NAME[provider] ?? provider;

const MP4_PROBLEM: Record<string, string> = {
  not_mp4: 'o arquivo não é um MP4',
  truncated: 'o arquivo está truncado ou corrompido',
  no_moov: 'o arquivo veio incompleto (sem o índice)',
  no_video: 'o arquivo não tem faixa de vídeo',
};

export class X5Executor {
  readonly #pool: Pool;
  readonly #providers: ReadonlyMap<VideoProviderId, VideoProvider>;
  readonly #catalog: VideoProviderCatalog;
  readonly #media: MediaWriter | null;
  readonly #inspector: FrameInspector;
  readonly #policy: PolicyConfig;
  readonly #settings: X5Settings;
  readonly #log: Logger;
  readonly #root: string | undefined;
  readonly #ownerTimeZone: string | undefined;
  readonly #clock: () => Date;
  readonly #loadFacts: typeof loadSnapshot;

  constructor(options: X5Options) {
    this.#pool = options.pool;
    const all = [...(options.provider ? [options.provider] : []), ...(options.providers ?? [])];
    this.#providers = new Map(all.map((p) => [p.id, p]));
    this.#catalog = options.catalog;
    this.#media = options.media;
    this.#inspector = options.inspector ?? new UnavailableFrameInspector();
    this.#policy = options.policy;
    this.#settings = options.settings;
    this.#log = options.logger ?? noopLogger;
    this.#root = options.root;
    this.#ownerTimeZone = options.ownerTimeZone;
    this.#clock = options.clock ?? (() => new Date());
    this.#loadFacts = options.loadFacts ?? loadSnapshot;
  }

  handles(actionType: string): boolean {
    return actionType === ACTION_VIDEO;
  }

  /** O que a varredura enfileira: propostas de vídeo liberadas sem ação e vídeos parados além de `staleSeconds`. */
  pending(limit: number): Promise<Pending[]> {
    return findX5Work(this.#pool, {
      actionType: ACTION_VIDEO,
      staleSeconds: this.#settings.staleSeconds,
      limit,
    });
  }

  /**
   * Avança um vídeo UM passo. Idempotente e seguro com várias chamadas ao mesmo tempo: uma trava do banco (por proposta) deixa só uma
   * passada rodar, e `mark_proposal` deixa só uma começar.
   */
  async run(
    proposalId: string,
    options: { trigger?: X5Trigger; eventId?: string | null } = {},
  ): Promise<X5Outcome> {
    const lock = await this.#lock(proposalId);
    if (!lock) return { kind: 'ignored', reason: 'busy' };
    try {
      return await this.#run(proposalId, options.trigger ?? 'event', options.eventId ?? null);
    } finally {
      await lock.release();
    }
  }

  // --- Entrada --------------------------------------------------------------------------------------------------------

  async #lock(proposalId: string): Promise<{ release(): Promise<void> } | null> {
    const key = `x5:${proposalId}`;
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
          client.release(true); // a conexão encerrada solta a trava
        }
      },
    };
  }

  async #run(proposalId: string, trigger: X5Trigger, eventId: string | null): Promise<X5Outcome> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal) return { kind: 'ignored', reason: 'not_found' };
    if (!this.handles(proposal.actionType)) return { kind: 'ignored', reason: 'not_x5' };
    const existing = await findActionByProposal(this.#pool, proposalId);
    const cause: Cause = {
      correlationId: await correlationOf(this.#pool, proposal),
      causationId: eventId,
    };

    if (proposal.status === 'executing') {
      if (!existing || existing.status !== 'started') return { kind: 'ignored', reason: 'busy' };
      const releasedBy: ReleasedBy = (await wasApproved(this.#pool, proposal.id))
        ? 'approved'
        : 'allowed';
      return this.#drive({
        proposal,
        action: existing,
        cause,
        releasedBy,
        trigger,
        fresh: false,
        notes: {},
      });
    }
    if (['executed', 'failed', 'rolled_back'].includes(proposal.status)) {
      return { kind: 'ignored', reason: 'already_done' };
    }
    if (proposal.status !== 'allowed' && proposal.status !== 'approved') {
      return { kind: 'ignored', reason: 'not_released' };
    }

    // Liberada e sem ação: só começa se o vídeo ainda está esperando (o motor pode tê-lo cancelado enquanto o cartão esperava).
    const creative = await loadCreativeByProposal(this.#pool, proposal.id);
    if (!creative) return { kind: 'ignored', reason: 'not_found' };
    if (creative.status !== 'requested') return { kind: 'ignored', reason: 'cancelled' };

    const releasedBy: ReleasedBy = proposal.status === 'approved' ? 'approved' : 'allowed';
    let actionId: string;
    try {
      actionId = await startAction(this.#pool, {
        identity: X5_IDENTITY,
        proposal,
        cause,
        request: {
          actionType: proposal.actionType,
          proposalId: proposal.id,
          releasedBy,
          target: proposal.target,
          payload: proposal.payload,
        },
      });
    } catch (error) {
      // O banco é quem diz se a proposta pode executar (INV-002): outro executor ganhou a corrida, venceu o prazo, o kill switch
      // subiu... Nada disso é falha do trabalho, e nenhuma ação nasceu.
      const reason = IGNORED_BY_TAG[parseDbError(error).tag ?? ''];
      if (reason) return { kind: 'ignored', reason };
      throw error;
    }
    const action = (await findAction(this.#pool, actionId)) as ActionRow;
    return this.#drive({ proposal, action, cause, releasedBy, trigger, fresh: false, notes: {} });
  }

  // --- O laço ---------------------------------------------------------------------------------------------------------

  async #drive(ctx: Ctx): Promise<X5Outcome> {
    try {
      let creative = await loadCreativeByProposal(this.#pool, ctx.proposal.id);
      if (!creative)
        throw new Refusal(
          'stuck',
          'O vídeo desta proposta não existe mais; nada mais foi enviado.',
        );
      if (ctx.trigger === 'resume') {
        const resumes = await bumpResumes(this.#pool, creative.id);
        ctx.notes.resumes = resumes;
        this.#log.warn(
          {
            proposalId: ctx.proposal.id,
            creativeId: creative.id,
            retomada: resumes,
            parado: Math.round(creative.idleSeconds),
          },
          'vídeo parado: retomando de onde ficou',
        );
        if (resumes > this.#settings.maxResumes) {
          throw new Refusal(
            'stuck',
            `A geração travou ${resumes - 1} vezes no mesmo ponto e foi encerrada.${
              creative.costUsdMicros === null
                ? ''
                : ` O custo (${formatMicros(creative.costUsdMicros)}) já foi contado.`
            } Confira o painel do provedor antes de pedir de novo.`,
          );
        }
      }
      if (creative.status === 'requested') {
        await this.#begin(ctx, creative);
        ctx.fresh = true;
        creative = (await loadCreative(this.#pool, creative.id)) as CreativeRow;
      }
      const outcome = await this.#advance(ctx, creative);
      // O que esta passada descobriu (envio, consulta) fica na ação: a próxima passada pode ser outro processo.
      if (outcome.kind === 'waiting') await mergeResponse(this.#pool, ctx.action.id, ctx.notes);
      return outcome;
    } catch (error) {
      if (error instanceof Refusal) return this.#fail(ctx, error);
      throw error; // infraestrutura: a fila tenta de novo, e a varredura retoma o vídeo se ele ficar parado
    }
  }

  /** O que as passadas anteriores deixaram em `actions.response` mais o que esta descobriu: a conclusão da ação parte daqui. */
  async #responseWith(ctx: Ctx, extra: Record<string, unknown>): Promise<Record<string, unknown>> {
    const current = await findAction(this.#pool, ctx.action.id);
    return { ...(current?.response ?? {}), ...ctx.notes, ...extra };
  }

  async #fail(ctx: Ctx, refusal: Refusal): Promise<X5Outcome> {
    const { proposal, action, cause } = ctx;
    const creative = await loadCreativeByProposal(this.#pool, proposal.id);
    const concluded = await finishFailed(this.#pool, {
      identity: X5_IDENTITY,
      actionId: action.id,
      proposalId: proposal.id,
      cause,
      message: refusal.message,
      response: await this.#responseWith(ctx, {
        failure: { code: refusal.code, message: refusal.message },
      }),
      inside: async (tx) => {
        if (!creative) return;
        const moved = await markFailed(tx, {
          creativeId: creative.id,
          code: refusal.code,
          message: refusal.message,
          providerFailed: refusal.providerFailed,
        });
        if (!moved) return; // o vídeo já estava em outro estado: a ação termina mesmo assim
        await emit(tx, {
          type: 'creative.failed',
          subject: { type: 'creative', id: creative.id },
          actor: X5_IDENTITY.actor,
          payload: { code: refusal.code, message: refusal.message.slice(0, 500) },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `creative.failed:${creative.id}`,
        });
      },
    });
    this.#log.warn(
      { proposalId: proposal.id, actionId: action.id, motivo: refusal.code },
      'vídeo terminou sem ser gerado',
    );
    return concluded
      ? { kind: 'failed', actionId: action.id, code: refusal.code, message: refusal.message }
      : { kind: 'ignored', reason: 'already_done' };
  }

  // --- Antes de gastar ------------------------------------------------------------------------------------------------

  /** As conferências que não custam nada, a reavaliação da política sob a trava do gasto e a passagem a `generating`. */
  async #begin(ctx: Ctx, creative: CreativeRow): Promise<void> {
    const { proposal } = ctx;
    const payload = VideoGeneratePayload.safeParse(proposal.payload);
    if (!payload.success || payload.data.creativeId !== creative.id) {
      throw new Refusal(
        'submit_refused',
        'A proposta não tem alvo ou conteúdo legível; nada foi enviado ao provedor.',
      );
    }
    const { provider: wanted, lengthSeconds, estimateUsdMicros } = payload.data;
    if (this.#providers.size === 0) {
      throw new Refusal(
        'provider_unavailable',
        'O executor não tem um provedor de vídeo configurado (VIDEO_PROVIDER); nada foi enviado nem cobrado.',
      );
    }
    if (!GENERATED_PRODUCTION_MODES.includes(creative.productionMode)) {
      throw new Refusal(
        'needs_real_creator',
        'Este vídeo pede um criador de verdade, que o Alfred não gera; nada foi enviado nem cobrado.',
      );
    }
    const provider = wanted === creative.provider ? this.#providers.get(wanted) : undefined;
    if (provider === undefined) {
      throw new Refusal(
        'provider_unavailable',
        `O vídeo pede ${nameOf(creative.provider)}, mas o executor está configurado para ${[...this.#providers.keys()].map(nameOf).join(' e ')}; nada foi enviado nem cobrado.`,
      );
    }
    const config = this.#catalog.get(provider.id);
    if (!config.commercial_use_ok) {
      throw new Refusal(
        'provider_not_licensed',
        `A licença de uso comercial de ${nameOf(provider.id)} ainda não foi confirmada por você (pendência P3); nada foi enviado nem cobrado.`,
      );
    }
    if (!secondsFit(config, lengthSeconds)) {
      throw new Refusal(
        'provider_limit',
        `${nameOf(provider.id)} não gera vídeos de ${lengthSeconds} s; nada foi enviado nem cobrado.`,
      );
    }
    const fresh = provider.estimate(lengthSeconds).usdMicros;
    if (fresh > estimateUsdMicros || fresh > creative.estimateUsdMicros) {
      throw new Refusal(
        'policy_changed',
        `O preço de ${nameOf(provider.id)} subiu depois da proposta (de ${formatMicros(Math.min(estimateUsdMicros, creative.estimateUsdMicros))} para ${formatMicros(fresh)}); nada foi enviado nem cobrado.`,
      );
    }
    ctx.notes.estimate = { usdMicros: fresh, seconds: lengthSeconds, provider: provider.id };

    // Sob a trava do gasto: o kill switch de agora (nível 3: nada sai, INV-011; lido primeiro para o dono ler o motivo certo), a
    // política de AGORA e a passagem a `generating` (que faz este vídeo contar como em voo para o próximo) numa transação só.
    await withBudgetLock(this.#pool, async (tx) => {
      const { level } = await getKillswitch(tx);
      if (level >= 3) {
        throw new Refusal(
          'kill_switch',
          'O kill switch está no nível 3 (congelado): nada foi enviado ao provedor. Depois de liberá-lo, o Alfred precisa propor de novo.',
        );
      }
      await this.#reevaluate(ctx, tx);
      if (!(await beginGeneration(tx, creative.id))) {
        throw new Refusal(
          'stuck',
          'O vídeo deixou de estar à espera da geração; nada foi enviado ao provedor.',
        );
      }
    });
    // INV-002: a reavaliação de agora fica registrada na ação, antes de qualquer efeito.
    await mergeResponse(this.#pool, ctx.action.id, ctx.notes);
    // INV-003: como desfazer fica gravado ANTES do efeito. O arquivo ainda não existe; a chave entra quando ele é guardado.
    await recordRollback(this.#pool, ctx.action.id, discardRecord(creative.id, null));
  }

  /** A política de agora contra a de quando foi liberada (INV-002). Lança `Refusal` se não vale mais. */
  async #reevaluate(ctx: Ctx, db: Queryable): Promise<void> {
    const { proposal } = ctx;
    const snapshot: FactSnapshot = await this.#loadFacts(db, proposal, {
      now: this.#clock(),
      root: this.#root,
      videoProviders: this.#catalog,
      ownerTimeZone: this.#ownerTimeZone,
    });
    const fresh: Decision = evaluate(
      {
        actionType: proposal.actionType,
        risk: proposal.risk,
        moneyAtRiskCents: proposal.moneyAtRiskCents,
      },
      snapshot,
      this.#policy,
    );
    const atRequest = await requestDecision(db, proposal.id);
    if (ctx.releasedBy === 'approved' && !atRequest) {
      throw new Refusal(
        'policy_changed',
        'A proposta foi aprovada, mas a decisão do pedido não está registrada; por segurança, nada foi enviado ao provedor.',
      );
    }
    const judgement = judgeExecution(ctx.releasedBy, atRequest ?? fresh, fresh);
    ctx.notes.reevaluation = {
      decision: fresh.decision,
      ruleIds: judgement.ruleIds,
      policyVersion: this.#policy.version,
      valid: judgement.valid,
      aiSpendAfterCents: snapshot.facts['account.ai_spend_after_cents'] ?? null,
      productCostAfterMicros: snapshot.facts['product.ai_cost_after_micros'] ?? null,
    };
    if (!judgement.valid) {
      throw new Refusal('policy_changed', `${judgement.reason} Nada foi enviado ao provedor.`);
    }
  }

  // --- Depois de começar: um passo por passada -------------------------------------------------------------------------

  async #advance(ctx: Ctx, creative: CreativeRow): Promise<X5Outcome> {
    switch (creative.providerState) {
      case 'none':
      case 'submitting':
        await this.#submit(ctx, creative);
        // Dá ao provedor um tempo antes da primeira consulta.
        return { kind: 'waiting', seconds: this.#settings.pollSeconds };
      case 'submitted':
        return this.#poll(ctx, creative);
      case 'succeeded':
        return this.#collect(ctx, creative);
      case 'failed':
        throw new Refusal(
          'generation_failed',
          `${nameOf(creative.provider)} informou que a geração falhou; nada foi cobrado.`,
          { providerFailed: true },
        );
    }
  }

  /** O provedor deste vídeo (o que a proposta pediu e o `#begin` conferiu). */
  #providerFor(creative: CreativeRow): VideoProvider {
    const provider = this.#providers.get(creative.provider);
    if (!provider) {
      throw new Refusal(
        'provider_unavailable',
        `O executor não tem mais ${nameOf(creative.provider)} configurado; nada mais foi enviado.`,
      );
    }
    return provider;
  }

  /**
   * O pedido de UM vídeo: o texto do roteiro que o Auditor já leu, a referência única que o provedor guarda (G-113) e o MÁXIMO aprovado
   * (a estimativa que a política conferiu). A Dreamina recebe o pedido no método novo (`ugc-video-production.md`, T-1112) com as fotos
   * reais do produto como referência nomeada; a Kling e o Veo continuam com o montador antigo.
   */
  async #jobFor(ctx: Ctx, creative: CreativeRow, lengthSeconds: number): Promise<VideoJob> {
    const script = CreativeScript.safeParse(creative.script);
    if (!script.success) {
      throw new Refusal(
        'submit_refused',
        'O roteiro guardado não bate com o contrato; nada foi enviado ao provedor.',
      );
    }
    const payload = VideoGeneratePayload.safeParse(ctx.proposal.payload);
    const maxUsdMicros = Math.min(
      creative.estimateUsdMicros,
      payload.success ? payload.data.estimateUsdMicros : creative.estimateUsdMicros,
    );
    const base = {
      clientRef: creative.clientRef,
      seconds: lengthSeconds,
      aspect: '9:16' as const,
      maxUsdMicros,
      title: creative.name,
    };
    if (creative.provider === 'dreamina') {
      const config = this.#catalog.get('dreamina');
      const wanted =
        config.options.image_to_video === true ? Number(config.options.reference_images ?? 0) : 0;
      const images = await productReferenceImages(
        this.#pool,
        creative.productId,
        Number.isInteger(wanted) ? Math.max(0, Math.min(wanted, 9)) : 0,
      );
      try {
        const built = buildDreaminaPrompt(script.data, {
          seconds: lengthSeconds,
          references: images.length,
          maxChars: Number(config.options.prompt_max_chars ?? 4000),
        });
        return { ...base, prompt: built.prompt, negativePrompt: null, images };
      } catch {
        throw new Refusal(
          'submit_refused',
          'O roteiro não cabe no pedido à Dreamina mesmo encurtado; nada foi enviado.',
        );
      }
    }
    let built;
    try {
      built = buildVideoPrompt(script.data, lengthSeconds);
    } catch {
      throw new Refusal(
        'submit_refused',
        'O roteiro não cabe no pedido ao provedor mesmo encurtado; nada foi enviado.',
      );
    }
    // M5: só texto para vídeo. A foto do produto ainda não está no espelho do catálogo (G-119).
    return { ...base, prompt: built.prompt, negativePrompt: built.negativePrompt, images: [] };
  }

  async #lengthOf(ctx: Ctx): Promise<number> {
    const payload = VideoGeneratePayload.safeParse(ctx.proposal.payload);
    if (!payload.success) {
      throw new Refusal(
        'submit_refused',
        'A proposta não tem conteúdo legível; nada foi enviado ao provedor.',
      );
    }
    return payload.data.lengthSeconds;
  }

  /**
   * O envio. Primeira passada: `submit`. Retomada (o vídeo já estava em "enviando", então uma tentativa anterior PODE ter chegado ao
   * provedor): onde ele sabe procurar pela referência, a retomada procura e adota o job; onde não sabe, o desfecho é desconhecido e o
   * Alfred não reenvia (G-113).
   */
  async #submit(ctx: Ctx, creative: CreativeRow): Promise<void> {
    const provider = this.#providerFor(creative);
    const job = await this.#jobFor(ctx, creative, await this.#lengthOf(ctx));

    if (!ctx.fresh) {
      // Uma tentativa anterior PODE ter chegado ao provedor (o processo caiu, ou a fila tentou de novo depois de um erro).
      if (!provider.canLookup) throw this.#unknown(creative);
      const found = await this.#lookup(provider, job, creative);
      if (found) {
        await markSubmitted(this.#pool, creative.id, found);
        ctx.notes.submit = { adopted: true };
        return;
      }
      // O provedor não tem o pedido: reenviar é seguro, e a referência única do cliente impede o pagamento em dobro.
    }
    try {
      const { providerJobId } = await provider.submit(job);
      await markSubmitted(this.#pool, creative.id, providerJobId);
      ctx.notes.submit = { adopted: false };
    } catch (error) {
      if (!isVideoProviderError(error)) throw error;
      await this.#afterSubmitError(ctx, creative, provider, job, error);
    }
  }

  async #lookup(
    provider: VideoProvider,
    job: VideoJob,
    creative: CreativeRow,
  ): Promise<string | null> {
    try {
      return (
        (await provider.lookup({ clientRef: job.clientRef, images: job.images }))?.providerJobId ??
        null
      );
    } catch (error) {
      // O provedor não consegue dizer se o envio chegou (a Dreamina sem o registro do envio): não reenviar (INV-011).
      if (isVideoProviderError(error) && error.reason === 'submission_unknown') {
        throw this.#unknown(creative);
      }
      throw error;
    }
  }

  #unknown(creative: CreativeRow): Refusal {
    return new Refusal(
      'submission_unknown',
      `Não sei se ${nameOf(creative.provider)} recebeu este pedido (a conexão caiu no envio) e ele não deixa conferir. Para não pagar duas vezes, não reenviei. Confira o painel do provedor e peça de novo se for o caso.`,
    );
  }

  async #afterSubmitError(
    ctx: Ctx,
    creative: CreativeRow,
    provider: VideoProvider,
    job: VideoJob,
    error: VideoProviderError,
  ): Promise<void> {
    // O orçamento passou do máximo aprovado (ADR-050): nada foi gerado nem cobrado, e o dono decide se pede de novo com outro teto.
    if (error.reason === 'over_ceiling') {
      const quoted = Number(error.details?.quotedUsdMicros);
      const max = Number(error.details?.maxUsdMicros);
      ctx.notes.quote = { quotedUsdMicros: quoted, maxUsdMicros: max };
      throw new Refusal(
        'policy_changed',
        Number.isSafeInteger(quoted) && Number.isSafeInteger(max)
          ? `${nameOf(creative.provider)} orçou ${formatMicros(quoted)}, acima do aprovado (${formatMicros(max)}); nada foi gerado nem cobrado.`
          : `${nameOf(creative.provider)} orçou acima do aprovado; nada foi gerado nem cobrado.`,
      );
    }
    // O provedor DISSE não: nada foi aceito, nada foi cobrado.
    if (
      error.reason === 'rejected' ||
      error.reason === 'unauthorized' ||
      error.reason === 'unsupported' ||
      error.reason === 'bad_destination'
    ) {
      const found =
        provider.canLookup && error.reason === 'rejected'
          ? await this.#lookup(provider, job, creative)
          : null;
      if (found) {
        // Recusou por "referência repetida": o primeiro envio tinha chegado. Adota o job em vez de dar o pedido por perdido.
        await markSubmitted(this.#pool, creative.id, found);
        ctx.notes.submit = { adopted: true };
        return;
      }
      throw new Refusal(
        'submit_refused',
        error.reason === 'unauthorized'
          ? creative.provider === 'dreamina'
            ? 'A Dreamina não está conectada no executor; nada foi enviado nem cobrado. Conecte a conta em Conexões.'
            : `${nameOf(creative.provider)} recusou a chave de acesso do Alfred; nada foi enviado nem cobrado. Confira a chave no executor.`
          : `${nameOf(creative.provider)} recusou o pedido; nada foi cobrado.`,
      );
    }
    // Desfecho DESCONHECIDO (indisponível, prazo, rede, resposta fora do contrato): o pedido pode ter sido aceito (e cobrado).
    if (!provider.canLookup) throw this.#unknown(creative);
    const found = await this.#lookup(provider, job, creative);
    if (found) {
      await markSubmitted(this.#pool, creative.id, found);
      ctx.notes.submit = { adopted: true };
      return;
    }
    throw error; // o provedor não tem o pedido: a fila tenta de novo, e a referência única impede o pagamento em dobro
  }

  /** Uma consulta: ainda não → volta a olhar; falhou → termina; pronto → registra o custo e segue para baixar. */
  async #poll(ctx: Ctx, creative: CreativeRow): Promise<X5Outcome> {
    const provider = this.#providerFor(creative);
    const maxWaitSeconds = this.#settings.maxWaitMinutes * 60;
    if (creative.submittedAgeSeconds !== null && creative.submittedAgeSeconds > maxWaitSeconds) {
      throw new Refusal(
        'generation_timeout',
        `${nameOf(creative.provider)} não terminou em ${this.#settings.maxWaitMinutes} min. Confira o painel dele: se o vídeo sair depois, o custo é cobrado mesmo assim.`,
      );
    }
    let polled;
    try {
      polled = await provider.poll(creative.providerJobId as string);
    } catch (error) {
      if (isVideoProviderError(error)) {
        if (error.reason === 'unauthorized') {
          throw new Refusal(
            'provider_unavailable',
            `${nameOf(creative.provider)} recusou a chave de acesso do Alfred ao consultar o vídeo. O pedido pode ter sido cobrado: confira o painel do provedor.`,
          );
        }
        if (error.reason === 'rejected') {
          throw new Refusal(
            'generation_failed',
            `${nameOf(creative.provider)} não reconhece mais este pedido. Confira o painel do provedor antes de pedir de novo.`,
          );
        }
      }
      throw error; // indisponível, prazo, rede, resposta fora do contrato: a fila tenta de novo
    }
    switch (polled.state) {
      case 'queued':
      case 'running':
        await heartbeat(this.#pool, creative.id);
        return { kind: 'waiting', seconds: this.#settings.pollSeconds };
      case 'failed':
        // O motivo que o provedor deu é texto de fora: não entra na frase (INV-004).
        throw new Refusal(
          'generation_failed',
          `${nameOf(creative.provider)} informou que a geração falhou; nada foi cobrado.`,
          { providerFailed: true },
        );
      case 'succeeded': {
        // O que se cobra é o orçamento do provedor para este job (a Dreamina: créditos × preço do crédito do dono, INV-010); sem ele, o preço
        // de hoje vezes os segundos que o Alfred pediu (não há API de fatura para conferir).
        const seconds = await this.#lengthOf(ctx);
        const costUsdMicros = polled.costUsdMicros ?? provider.estimate(seconds).usdMicros;
        const recorded = await recordProviderSuccess(this.#pool, {
          creativeId: creative.id,
          productId: creative.productId,
          provider: provider.id,
          seconds,
          costUsdMicros,
          meta: polled.meta,
        });
        ctx.notes.cost = { usdMicros: costUsdMicros, seconds, recorded };
        return this.#collect(ctx, (await loadCreative(this.#pool, creative.id)) as CreativeRow);
      }
    }
  }

  /**
   * O que o vídeo mostra. O custo já está no livro e o arquivo é bom: um inspetor com defeito não perde o vídeo, só o deixa SEM
   * resposta visual, e sem resposta o vídeo vai ao dono (INV-011).
   */
  async #inspect(bytes: Uint8Array, info: Mp4Info): Promise<VisualFindings> {
    try {
      return await this.#inspector.inspect({ bytes, probe: info });
    } catch (error) {
      this.#log.warn(
        { err: error, inspector: this.#inspector.id },
        'o inspetor de quadros falhou; o vídeo segue sem resposta visual',
      );
      return unknownFindings(this.#inspector.id);
    }
  }

  /** Baixa, confere, guarda e conclui. O custo já está no livro; um erro aqui não o apaga. */
  async #collect(ctx: Ctx, creative: CreativeRow): Promise<X5Outcome> {
    const provider = this.#providerFor(creative);
    let asset;
    try {
      asset = await provider.fetch(creative.providerJobId as string, {
        maxBytes: this.#settings.maxVideoBytes,
      });
    } catch (error) {
      if (isVideoProviderError(error)) {
        switch (error.reason) {
          case 'too_large':
            throw new Refusal(
              'too_large',
              `O vídeo passou do tamanho máximo aceito (${Math.round(this.#settings.maxVideoBytes / 1_048_576)} MB). O custo já foi contado.`,
            );
          case 'not_a_video':
            throw new Refusal(
              'not_mp4',
              'O provedor entregou algo que não é um vídeo. O custo já foi contado.',
            );
          case 'bad_destination':
            throw new Refusal(
              'fetch_failed',
              'O endereço do vídeo que o provedor devolveu não é um endereço permitido; não baixei. O custo já foi contado.',
            );
          case 'rejected':
          case 'unauthorized':
          case 'unsupported':
            throw new Refusal(
              'fetch_failed',
              `Não consegui baixar o vídeo de ${nameOf(creative.provider)}. O custo já foi contado; confira o painel do provedor.`,
            );
          default:
            break;
        }
      }
      throw error; // indisponível, prazo, rede, resposta fora do contrato: a fila tenta de novo
    }

    const bytes = asset.bytes;
    let info;
    try {
      info = probeMp4(bytes);
    } catch (error) {
      if (error instanceof Mp4Error) {
        throw new Refusal(
          'not_mp4',
          `O arquivo que o provedor entregou não serve: ${MP4_PROBLEM[error.code] ?? 'não é um MP4 válido'}. O custo já foi contado.`,
        );
      }
      throw error;
    }
    const sha256 = sha256Hex(bytes);
    const key = mediaKey({ productId: creative.productId, creativeId: creative.id, sha256 });
    const media = this.#media;
    if (media === null) {
      throw new Refusal(
        'store_failed',
        'O executor não tem armazenamento configurado; o vídeo não foi guardado. O custo já foi contado.',
      );
    }
    try {
      await media.put(key, bytes, 'video/mp4');
      const head = await media.head(key);
      if (!head || head.bytes !== bytes.byteLength) {
        throw new Refusal(
          'store_failed',
          'O armazenamento guardou o arquivo incompleto; o vídeo não foi aproveitado. O custo já foi contado.',
        );
      }
    } catch (error) {
      if (error instanceof Refusal) throw error;
      if (
        isMediaStoreError(error) &&
        error.reason !== 'unavailable' &&
        error.reason !== 'timeout' &&
        error.reason !== 'network'
      ) {
        throw new Refusal(
          'store_failed',
          'O armazenamento recusou o vídeo; ele não foi guardado. O custo já foi contado.',
        );
      }
      throw error; // armazenamento fora do ar: a fila tenta de novo (o `put` com o mesmo conteúdo e a mesma chave é idempotente)
    }

    const probe = { ...info, sha256 };
    const visual = await this.#inspect(bytes, info);
    const costUsdMicros = creative.costUsdMicros as number;
    const { proposal, action, cause } = ctx;
    await finishSucceeded(this.#pool, {
      identity: X5_IDENTITY,
      actionId: action.id,
      proposalId: proposal.id,
      cause,
      response: await this.#responseWith(ctx, {
        media: { key, bytes: bytes.byteLength, sha256 },
        verifiedAt: this.#clock().toISOString(),
      }),
      rollback: discardRecord(creative.id, key),
      externalRef: creative.providerJobId as string,
      inside: async (tx) => {
        const moved = await markGenerated(tx, {
          creativeId: creative.id,
          mediaUri: mediaUriOf(key),
          sha256,
          bytes: bytes.byteLength,
          mediaType: 'video/mp4',
          media: probe,
          visual,
        });
        if (!moved) throw new Error(`o vídeo ${creative.id} não está mais em geração`);
        await emit(tx, {
          type: 'creative.ready',
          subject: { type: 'creative', id: creative.id },
          actor: X5_IDENTITY.actor,
          payload: { creativeId: creative.id, costUsdMicros },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `creative.ready:${creative.id}`,
        });
      },
    });
    this.#log.info(
      {
        proposalId: proposal.id,
        actionId: action.id,
        creativeId: creative.id,
        bytes: bytes.byteLength,
        centavos: microsToCentsCeil(costUsdMicros),
      },
      'vídeo gerado, conferido e guardado',
    );
    return { kind: 'succeeded', actionId: action.id };
  }
}

/** Como desfazer um vídeo (INV-003): marcá-lo como rejeitado. O arquivo nunca é apagado (INV-006). */
export const DISCARD_KIND = 'creative.discard';
export const discardRecord = (
  creativeId: string,
  objectKey: string | null,
): { kind: typeof DISCARD_KIND; creativeId: string; objectKey: string | null } => {
  if (objectKey !== null && !isMediaKey(objectKey))
    throw new Error('chave de objeto fora do formato');
  return { kind: DISCARD_KIND, creativeId, objectKey };
};
