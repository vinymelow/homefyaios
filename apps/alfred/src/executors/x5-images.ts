/**
 * O executor X5 de imagens (M5b; ADR-046 pontos 3 e 4, IMPLEMENTATION.md §10.9): o ÚNICO código com a credencial que COBRA do provedor de imagem
 * e do armazenamento (INV-001). Cumpre `image.generate`, uma imagem por proposta, pelo mesmo laço do vídeo (ADR-041) com UMA diferença: a imagem é
 * SÍNCRONA. A chamada ao provedor devolve os bytes (segundos), então não há consulta agendada; cada passada vai do começo ao fim.
 *
 * O laço de uma passada:
 *   a. numa transação: `mark_proposal(executing)`, a ação nasce `started` (chave `x5:<proposalId>`), `action.started`;
 *   b. sob a trava `x5:budget` (a MESMA do vídeo: o teto diário e o do produto são um só, G-163), numa transação só: reavalia a política com os
 *      fatos de AGORA (`judgeExecution`, INV-002; a conta soma o que está em voo), relê o kill switch e passa o ativo a `generating`, com o
 *      instante do envio gravado ANTES de chamar o provedor (G-113);
 *   c. `generate` ao provedor, com a referência real do produto;
 *   d. o custo entra no livro (`cost_ledger`, `ref_type = page_asset`) ANTES de conferir o arquivo: um arquivo recusado depois continua contado
 *      (INV-010);
 *   e. confere pelos BYTES (nunca pelo tipo que o provedor diz, INV-004): é PNG, JPEG, WebP ou GIF, cabe no teto de bytes e tem EXATAMENTE as
 *      medidas do roteiro; `sha256`, `put` e `head` para conferir o tamanho;
 *   f. numa transação: o ativo vai a `generated`, a ação termina `succeeded` com `rollback` `asset.discard`, a proposta vira `executed` e saem
 *      `action.succeeded` e `page.asset.generated`.
 *
 * Duas famílias de falha, como no X1 e no vídeo. A do TRABALHO (o provedor recusou, o arquivo não serve, a política mudou) é uma `Refusal`: a ação e
 * o ativo terminam `failed` com o motivo em português e não se repetem sozinhos. A de INFRAESTRUTURA (o banco que piscou, o armazenamento fora do
 * ar DEPOIS de pago) sobe como erro: a fila tenta de novo, e a varredura retoma o ativo se ele ficar parado.
 *
 * Não paga duas vezes por dúvida (G-113): se o processo cair depois de `generating` e antes do custo, a retomada NÃO reenvia (o provedor de imagem
 * não deixa conferir por referência): o ativo termina `failed` com `submission_unknown`, o dono é avisado e decide. Se cair depois do custo e antes
 * de guardar, os bytes se perderam e o custo já está contado: `stuck`, sem reenviar. O arquivo nunca é apagado (INV-006).
 *
 * Tudo o que o provedor devolve (bytes, textos, ids) é conteúdo NÃO confiável (INV-004): nenhuma mensagem para o dono repete o que veio dele.
 */
import {
  microsToCentsCeil,
  type PageAssetFailureCode,
  type PageAssetMediaType,
} from '@homefy/contracts';
import { ImageGeneratePayload } from '@homefy/contracts/proposals';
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
import { isImageProviderError, type ImageProvider } from '../connectors/image/types';
import { sniffImage } from '../connectors/image/png';
import { isMediaStoreError } from '../connectors/storage/errors';
import { assetKey, isAssetKey, mediaUriOf, sha256Hex } from '../connectors/storage/key';
import type { MediaWriter } from '../connectors/storage/types';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import {
  estimateImageMicros,
  sizeFits,
  type ImageProviderCatalog,
} from '../page-assets/image-providers';
import { loadSnapshot, type StoredProposal } from '../policy/facts';
import { ACTION_IMAGE } from '../policy/image-facts';
import { requestDecision } from '../policy/stored';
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
import { mergeResponse, withBudgetLock } from './x5-store';
import {
  beginGeneration,
  findImageWork,
  loadAsset,
  loadAssetByProposal,
  markFailed,
  markGenerated,
  recordProviderCost,
  type AssetRow,
  type ImagePending,
} from './x5-images-store';

export { ACTION_IMAGE };

export type ImageIgnoredReason =
  | 'not_found'
  | 'not_image'
  | 'not_released'
  | 'already_done'
  | 'busy'
  | 'frozen'
  | 'expired'
  | 'denied'
  | 'cancelled';

export type ImageOutcome =
  | { kind: 'ignored'; reason: ImageIgnoredReason }
  | { kind: 'succeeded'; actionId: string }
  | { kind: 'failed'; actionId: string; code: PageAssetFailureCode; message: string };

/** Por que esta passada começou: o aviso de uma decisão, ou a varredura que achou o ativo parado. */
export type ImageTrigger = 'event' | 'resume';

export interface X5ImageOptions {
  /** O pool do papel `executor_rw`. */
  pool: Pool;
  /** O provedor que gera (`IMAGE_PROVIDER`); `null`: sem provedor configurado, o X5 não gera nenhuma imagem (INV-011). */
  provider: ImageProvider | null;
  /** Os provedores configurados (licença, preço, tamanho): a política e o X5 leem o mesmo arquivo. */
  catalog: ImageProviderCatalog;
  /** O armazenamento do ativo, com a credencial de ESCRITA (só este processo a tem, INV-001); `null` quando não há provedor. */
  media: MediaWriter | null;
  policy: PolicyConfig;
  settings: X5Settings;
  logger?: Logger;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
  /** O fuso do dono: o dia do teto diário de IA. */
  ownerTimeZone?: string;
  clock?: () => Date;
  /** Quem monta o retrato dos fatos; os testes trocam. */
  loadFacts?: typeof loadSnapshot;
}

/** Uma recusa do TRABALHO: a ação e o ativo terminam `failed` com este texto e não se repetem sozinhos. */
class Refusal extends Error {
  readonly code: PageAssetFailureCode;
  constructor(code: PageAssetFailureCode, message: string) {
    super(message);
    this.name = 'Refusal';
    this.code = code;
  }
}

interface Ctx {
  proposal: StoredProposal;
  action: ActionRow;
  cause: Cause;
  releasedBy: ReleasedBy;
  trigger: ImageTrigger;
  /** O que a execução foi descobrindo (reavaliação, custo, arquivo): vai para `actions.response`. */
  notes: Record<string, unknown>;
}

/** O que o banco diz com `mark_proposal` e a inserção da ação: nada disso é falha do trabalho, e nenhuma ação nasce. */
const IGNORED_BY_TAG: Record<string, ImageIgnoredReason> = {
  PROPOSAL_NOT_RELEASED: 'not_released',
  PROPOSAL_WITHOUT_ALLOW: 'not_released',
  PROPOSAL_WITHOUT_APPROVAL: 'not_released',
  PROPOSAL_EXPIRED: 'expired',
  PROPOSAL_DENIED: 'denied',
  KILLSWITCH_FROZEN: 'frozen',
};

const PROVIDER_NAME: Record<string, string> = {
  openai: 'o provedor de imagem (OpenAI)',
  google: 'o provedor de imagem (Google)',
  fake: 'o provedor falso',
};
const nameOf = (provider: string): string => PROVIDER_NAME[provider] ?? provider;

export class X5ImageExecutor {
  readonly #pool: Pool;
  readonly #provider: ImageProvider | null;
  readonly #catalog: ImageProviderCatalog;
  readonly #media: MediaWriter | null;
  readonly #policy: PolicyConfig;
  readonly #settings: X5Settings;
  readonly #log: Logger;
  readonly #root: string | undefined;
  readonly #ownerTimeZone: string | undefined;
  readonly #clock: () => Date;
  readonly #loadFacts: typeof loadSnapshot;

  constructor(options: X5ImageOptions) {
    this.#pool = options.pool;
    this.#provider = options.provider;
    this.#catalog = options.catalog;
    this.#media = options.media;
    this.#policy = options.policy;
    this.#settings = options.settings;
    this.#log = options.logger ?? noopLogger;
    this.#root = options.root;
    this.#ownerTimeZone = options.ownerTimeZone;
    this.#clock = options.clock ?? (() => new Date());
    this.#loadFacts = options.loadFacts ?? loadSnapshot;
  }

  handles(actionType: string): boolean {
    return actionType === ACTION_IMAGE;
  }

  /** A proposta é de imagem? Quem despacha pergunta antes de escolher o executor. */
  async owns(proposalId: string): Promise<boolean> {
    const { rows } = await this.#pool.query<{ action_type: string }>(
      'SELECT action_type FROM proposals WHERE id = $1',
      [proposalId],
    );
    return rows[0] !== undefined && this.handles(rows[0].action_type);
  }

  /** O que a varredura enfileira: propostas de imagem liberadas sem ação e ativos parados além de `staleSeconds`. */
  pending(limit: number): Promise<ImagePending[]> {
    return findImageWork(this.#pool, {
      actionType: ACTION_IMAGE,
      staleSeconds: this.#settings.staleSeconds,
      limit,
    });
  }

  /**
   * Cumpre UMA imagem. Idempotente e seguro com várias chamadas ao mesmo tempo: uma trava do banco (por proposta) deixa só uma passada rodar,
   * e `mark_proposal` deixa só uma começar.
   */
  async run(
    proposalId: string,
    options: { trigger?: ImageTrigger; eventId?: string | null } = {},
  ): Promise<ImageOutcome> {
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

  async #run(
    proposalId: string,
    trigger: ImageTrigger,
    eventId: string | null,
  ): Promise<ImageOutcome> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal) return { kind: 'ignored', reason: 'not_found' };
    if (!this.handles(proposal.actionType)) return { kind: 'ignored', reason: 'not_image' };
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
      return this.#drive({ proposal, action: existing, cause, releasedBy, trigger, notes: {} });
    }
    if (['executed', 'failed', 'rolled_back'].includes(proposal.status)) {
      return { kind: 'ignored', reason: 'already_done' };
    }
    if (proposal.status !== 'allowed' && proposal.status !== 'approved') {
      return { kind: 'ignored', reason: 'not_released' };
    }

    // Liberada e sem ação: só começa se o ativo ainda está esperando (o motor pode tê-lo cancelado enquanto o cartão esperava).
    const asset = await loadAssetByProposal(this.#pool, proposal.id);
    if (!asset) return { kind: 'ignored', reason: 'not_found' };
    if (asset.status !== 'requested') return { kind: 'ignored', reason: 'cancelled' };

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
      // O banco é quem diz se a proposta pode executar (INV-002): outro executor ganhou a corrida, venceu o prazo, o kill switch subiu...
      // Nada disso é falha do trabalho, e nenhuma ação nasceu.
      const reason = IGNORED_BY_TAG[parseDbError(error).tag ?? ''];
      if (reason) return { kind: 'ignored', reason };
      throw error;
    }
    const action = (await findAction(this.#pool, actionId)) as ActionRow;
    return this.#drive({ proposal, action, cause, releasedBy, trigger, notes: {} });
  }

  // --- O laço ---------------------------------------------------------------------------------------------------------

  async #drive(ctx: Ctx): Promise<ImageOutcome> {
    try {
      const asset = await loadAssetByProposal(this.#pool, ctx.proposal.id);
      if (!asset) {
        throw new Refusal(
          'stuck',
          'O ativo desta proposta não existe mais; nada mais foi enviado.',
        );
      }
      if (asset.status === 'requested') {
        const begun = await this.#begin(ctx, asset);
        return await this.#generate(ctx, begun);
      }
      if (asset.status === 'generating') {
        // O ativo já passou a "gerando" numa passada anterior: o envio PODE ter chegado ao provedor, e os bytes não estão aqui.
        throw this.#resumeRefusal(ctx, asset);
      }
      // Em qualquer outro estado a ação ficou sem dono: encerra-a com o motivo, sem enviar nada.
      throw new Refusal(
        'stuck',
        'O ativo deixou de estar à espera da geração; nada foi enviado ao provedor.',
      );
    } catch (error) {
      if (error instanceof Refusal) return this.#fail(ctx, error);
      throw error; // infraestrutura: a fila tenta de novo, e a varredura retoma o ativo se ele ficar parado
    }
  }

  /** O que as passadas anteriores deixaram em `actions.response` mais o que esta descobriu: a conclusão da ação parte daqui. */
  async #responseWith(ctx: Ctx, extra: Record<string, unknown>): Promise<Record<string, unknown>> {
    const current = await findAction(this.#pool, ctx.action.id);
    return { ...(current?.response ?? {}), ...ctx.notes, ...extra };
  }

  async #fail(ctx: Ctx, refusal: Refusal): Promise<ImageOutcome> {
    const { proposal, action, cause } = ctx;
    const asset = await loadAssetByProposal(this.#pool, proposal.id);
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
        if (!asset) return;
        const moved = await markFailed(tx, {
          assetId: asset.id,
          code: refusal.code,
          message: refusal.message,
        });
        if (!moved) return; // o ativo já estava em outro estado: a ação termina mesmo assim
        await emit(tx, {
          type: 'page.asset.failed',
          subject: { type: 'page_asset', id: asset.id },
          actor: X5_IDENTITY.actor,
          payload: { code: refusal.code, message: refusal.message.slice(0, 500) },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `page.asset.failed:${asset.id}`,
        });
      },
    });
    this.#log.warn(
      { proposalId: proposal.id, actionId: action.id, motivo: refusal.code },
      'ativo da página terminou sem ser gerado',
    );
    return concluded
      ? { kind: 'failed', actionId: action.id, code: refusal.code, message: refusal.message }
      : { kind: 'ignored', reason: 'already_done' };
  }

  // --- Antes de gastar ------------------------------------------------------------------------------------------------

  /** As conferências que não custam nada, a reavaliação da política sob a trava do gasto e a passagem a `generating`. */
  async #begin(ctx: Ctx, asset: AssetRow): Promise<AssetRow> {
    const { proposal } = ctx;
    const payload = ImageGeneratePayload.safeParse(proposal.payload);
    if (!payload.success || payload.data.assetId !== asset.id) {
      throw new Refusal(
        'submit_refused',
        'A proposta não tem alvo ou conteúdo legível; nada foi enviado ao provedor.',
      );
    }
    const { provider: wanted, width, height, estimateUsdMicros } = payload.data;
    const provider = this.#provider;
    if (!provider) {
      throw new Refusal(
        'provider_unavailable',
        'O executor não tem um provedor de imagem configurado (IMAGE_PROVIDER); nada foi enviado nem cobrado.',
      );
    }
    if (wanted !== provider.id || asset.provider !== provider.id) {
      throw new Refusal(
        'provider_unavailable',
        `O ativo pede ${nameOf(asset.provider)}, mas o executor está configurado para ${nameOf(provider.id)}; nada foi enviado nem cobrado.`,
      );
    }
    if (width !== asset.width || height !== asset.height) {
      throw new Refusal(
        'submit_refused',
        'O tamanho da proposta não é o do roteiro do ativo; nada foi enviado ao provedor.',
      );
    }
    if (!this.#media) {
      throw new Refusal(
        'store_failed',
        'O executor não tem armazenamento configurado; nada foi enviado nem cobrado.',
      );
    }
    const config = this.#catalog.get(provider.id);
    if (!config.commercial_use_ok) {
      throw new Refusal(
        'provider_not_licensed',
        `A licença de uso comercial de ${nameOf(provider.id)} ainda não foi confirmada por você (pendência P-09); nada foi enviado nem cobrado.`,
      );
    }
    if (!sizeFits(config, width, height)) {
      throw new Refusal(
        'provider_limit',
        `${nameOf(provider.id)} não gera imagens de ${width}×${height}; nada foi enviado nem cobrado.`,
      );
    }
    const fresh = estimateImageMicros(config);
    if (fresh > estimateUsdMicros || fresh > asset.estimateUsdMicros) {
      throw new Refusal(
        'policy_changed',
        `O preço de ${nameOf(provider.id)} subiu depois da proposta (de ${formatMicros(Math.min(estimateUsdMicros, asset.estimateUsdMicros))} para ${formatMicros(fresh)}); nada foi enviado nem cobrado.`,
      );
    }
    ctx.notes.estimate = { usdMicros: fresh, provider: provider.id };

    // Sob a trava do gasto: o kill switch de agora (nível 3: nada sai, INV-011; lido primeiro para o dono ler o motivo certo), a política de
    // AGORA e a passagem a `generating` (que faz este ativo contar como em voo para o próximo) numa transação só.
    await withBudgetLock(this.#pool, async (tx) => {
      const { level } = await getKillswitch(tx);
      if (level >= 3) {
        throw new Refusal(
          'kill_switch',
          'O kill switch está no nível 3 (congelado): nada foi enviado ao provedor. Depois de liberá-lo, o Alfred precisa propor de novo.',
        );
      }
      await this.#reevaluate(ctx, tx);
      if (!(await beginGeneration(tx, asset.id))) {
        throw new Refusal(
          'stuck',
          'O ativo deixou de estar à espera da geração; nada foi enviado ao provedor.',
        );
      }
    });
    // INV-002: a reavaliação de agora fica registrada na ação, antes de qualquer efeito.
    await mergeResponse(this.#pool, ctx.action.id, ctx.notes);
    // INV-003: como desfazer fica gravado ANTES do efeito. O arquivo ainda não existe; a chave entra quando ele é guardado.
    await recordRollback(this.#pool, ctx.action.id, discardRecord(asset.id, null));
    return (await loadAsset(this.#pool, asset.id)) as AssetRow;
  }

  /** A política de agora contra a de quando foi liberada (INV-002). Lança `Refusal` se não vale mais. */
  async #reevaluate(ctx: Ctx, db: Queryable): Promise<void> {
    const { proposal } = ctx;
    const snapshot: FactSnapshot = await this.#loadFacts(db, proposal, {
      now: this.#clock(),
      root: this.#root,
      imageProviders: this.#catalog,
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
      aiSiteSpendAfterCents: snapshot.facts['account.ai_site_spend_after_cents'] ?? null,
      productSiteCostAfterCents: snapshot.facts['product.ai_site_cost_after_cents'] ?? null,
    };
    if (!judgement.valid) {
      throw new Refusal('policy_changed', `${judgement.reason} Nada foi enviado ao provedor.`);
    }
  }

  // --- Depois de começar ---------------------------------------------------------------------------------------------

  /**
   * Uma retomada: o ativo já estava em "gerando". Com o custo gravado, o provedor entregou e cobrou, mas os bytes se perderam com a passada
   * que caiu; sem custo, o envio pode ter chegado. Nos dois casos NÃO se reenvia (G-113).
   */
  #resumeRefusal(ctx: Ctx, asset: AssetRow): Refusal {
    ctx.notes.resumed = ctx.trigger === 'resume';
    if (asset.costUsdMicros !== null) {
      return new Refusal(
        'stuck',
        `A geração foi paga (${formatMicros(asset.costUsdMicros)}), mas o arquivo não chegou a ser guardado. Não gerei de novo para não pagar duas vezes; peça a imagem outra vez se quiser.`,
      );
    }
    return new Refusal(
      'submission_unknown',
      `Não sei se ${nameOf(asset.provider)} recebeu este pedido (o processo caiu no envio) e ele não deixa conferir. Para não pagar duas vezes, não reenviei. Confira o painel do provedor e peça de novo se for o caso.`,
    );
  }

  /** O envio, o custo, a conferência dos bytes, o armazenamento e a conclusão. */
  async #generate(ctx: Ctx, asset: AssetRow): Promise<ImageOutcome> {
    const provider = this.#provider as ImageProvider;
    const media = this.#media as MediaWriter;

    let result;
    try {
      result = await provider.generate({
        clientRef: asset.clientRef,
        kind: asset.kind,
        width: asset.width,
        height: asset.height,
        alt: asset.alt,
        textOnImage: asset.textOnImage,
        referenceUrl: asset.referenceUrl,
      });
    } catch (error) {
      if (isImageProviderError(error)) {
        switch (error.reason) {
          case 'refused':
            throw new Refusal(
              'submit_refused',
              `${nameOf(asset.provider)} recusou o pedido; nada foi cobrado.`,
            );
          case 'not_licensed':
            throw new Refusal(
              'provider_not_licensed',
              `${nameOf(asset.provider)} recusou o uso comercial; nada foi cobrado.`,
            );
          case 'limit':
            throw new Refusal(
              'provider_limit',
              `${nameOf(asset.provider)} recusou por limite de uso ou de tamanho; nada foi cobrado.`,
            );
          case 'bad_response':
            throw new Refusal(
              'generation_failed',
              `${nameOf(asset.provider)} respondeu fora do combinado. Pode ter cobrado: confira o painel dele antes de pedir de novo.`,
            );
          case 'unavailable':
            // A chamada é síncrona e pode ter sido aceita antes de a conexão cair: sem como conferir, não se reenvia (G-113).
            throw new Refusal(
              'provider_unavailable',
              `${nameOf(asset.provider)} não respondeu. Pode ter cobrado: confira o painel dele antes de pedir de novo.`,
            );
        }
      }
      throw error;
    }

    // O custo entra no livro ANTES de conferir o arquivo: dinheiro gasto é dinheiro gasto (INV-010).
    const costUsdMicros =
      Number.isSafeInteger(result.costUsdMicros) && result.costUsdMicros >= 0
        ? result.costUsdMicros
        : estimateImageMicros(this.#catalog.get(provider.id));
    const recorded = await recordProviderCost(this.#pool, {
      assetId: asset.id,
      productId: asset.productId,
      provider: provider.id,
      costUsdMicros,
      meta: result.meta,
    });
    ctx.notes.cost = { usdMicros: costUsdMicros, recorded };

    const bytes = result.bytes;
    if (bytes.byteLength > this.#settings.maxImageBytes) {
      throw new Refusal(
        'too_large',
        `A imagem passou do tamanho máximo aceito (${Math.round(this.#settings.maxImageBytes / 1_048_576)} MB). O custo já foi contado.`,
      );
    }
    // Pelos BYTES, nunca pelo tipo que o provedor diz (INV-004): SVG, HTML e lixo não viram ativo.
    const info = sniffImage(bytes);
    if (info === null) {
      throw new Refusal(
        'not_image',
        'O provedor entregou algo que não é uma imagem aceita (PNG, JPEG, WebP ou GIF). O custo já foi contado.',
      );
    }
    if (info.width !== asset.width || info.height !== asset.height) {
      throw new Refusal(
        'wrong_size',
        `A imagem veio com ${info.width}×${info.height}, e o roteiro pedia ${asset.width}×${asset.height}. O custo já foi contado.`,
      );
    }

    const sha256 = sha256Hex(bytes);
    const key = assetKey({ productId: asset.productId, sha256, mediaType: info.type });
    try {
      await media.put(key, bytes, info.type);
      const head = await media.head(key);
      if (!head || head.bytes !== bytes.byteLength) {
        throw new Refusal(
          'store_failed',
          'O armazenamento guardou o arquivo incompleto; a imagem não foi aproveitada. O custo já foi contado.',
        );
      }
    } catch (error) {
      if (error instanceof Refusal) throw error;
      if (isMediaStoreError(error)) {
        // Pago e não guardado: os bytes só existem nesta passada. Sem reenviar (G-113), o ativo termina `failed` com o custo contado.
        throw new Refusal(
          'store_failed',
          'O armazenamento não guardou a imagem; ela não foi aproveitada. O custo já foi contado.',
        );
      }
      throw error;
    }

    const { proposal, action, cause } = ctx;
    await finishSucceeded(this.#pool, {
      identity: X5_IDENTITY,
      actionId: action.id,
      proposalId: proposal.id,
      cause,
      response: await this.#responseWith(ctx, {
        media: { key, bytes: bytes.byteLength, sha256, type: info.type },
        verifiedAt: this.#clock().toISOString(),
      }),
      rollback: discardRecord(asset.id, key),
      externalRef: asset.clientRef,
      inside: async (tx) => {
        const moved = await markGenerated(tx, {
          assetId: asset.id,
          mediaUri: mediaUriOf(key),
          sha256,
          bytes: bytes.byteLength,
          mediaType: info.type as PageAssetMediaType,
          width: info.width,
          height: info.height,
        });
        if (!moved) throw new Error(`o ativo ${asset.id} não está mais em geração`);
        await emit(tx, {
          type: 'page.asset.generated',
          subject: { type: 'page_asset', id: asset.id },
          actor: X5_IDENTITY.actor,
          payload: { assetId: asset.id, costUsdMicros, bytes: bytes.byteLength },
          correlationId: cause.correlationId,
          causationId: cause.causationId,
          idempotencyKey: `page.asset.generated:${asset.id}`,
        });
      },
    });
    this.#log.info(
      {
        proposalId: proposal.id,
        actionId: action.id,
        assetId: asset.id,
        bytes: bytes.byteLength,
        centavos: microsToCentsCeil(costUsdMicros),
      },
      'ativo da página gerado, conferido e guardado',
    );
    return { kind: 'succeeded', actionId: action.id };
  }
}

/** Como desfazer um ativo (INV-003): marcá-lo como rejeitado. O arquivo nunca é apagado (INV-006). */
export const ASSET_DISCARD_KIND = 'asset.discard';
export const discardRecord = (
  assetId: string,
  objectKey: string | null,
): { kind: typeof ASSET_DISCARD_KIND; assetId: string; objectKey: string | null } => {
  if (objectKey !== null && !isAssetKey(objectKey)) {
    throw new Error('chave de objeto fora do formato');
  }
  return { kind: ASSET_DISCARD_KIND, assetId, objectKey };
};
