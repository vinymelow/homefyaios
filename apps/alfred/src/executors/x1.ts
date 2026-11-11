/**
 * O executor X1, Shopify (M3; ADR-036, IMPLEMENTATION.md §10.1 e §10.2): o ÚNICO código com credencial de escrita da loja.
 * Cumpre `shopify.update_description` e `shopify.publish_page` (escrever a descrição e o SEO de um produto),
 * `shopify.revert_page` (repor o estado de antes) e `shopify.create_draft_product` (criar o produto na loja como RASCUNHO,
 * ADR-059; o caminho próprio está em `#createDraft`), sempre pelo mesmo laço:
 *
 *   1. numa transação: `mark_proposal(executing)`, a ação nasce `started`, `action.started`;
 *   2. relê o produto na loja e REAVALIA a política com os fatos de agora (`judgeExecution`, INV-002): se não vale, a ação
 *      termina `failed` e nada é escrito;
 *   3. relê o kill switch (nível 3: nada é escrito, INV-011);
 *   4. grava o snapshot `pre_write` e como desfazer (INV-003) ANTES de escrever;
 *   5. escreve (`productUpdate`; ou `productCreate` em rascunho, no caminho de `#createDraft`);
 *   6. relê a loja e confere. Se não bateu, repõe o snapshot (e confere de novo);
 *   7. numa transação: a ação, a proposta e os eventos (`action.succeeded`, `page.published`).
 *
 * O estado é gravado antes de cada efeito, então uma queda no meio deixa a ação `started` e a varredura a retoma sem escrever
 * duas vezes: a retomada olha a loja e só continua o que falta (ADR-036 ponto 3).
 *
 * Duas famílias de falha, e o laço as trata diferente. A do TRABALHO (a loja recusou, a política mudou, a página foi editada
 * depois) é uma `Refusal`: a ação termina `failed` com o motivo em português e não se repete sozinha. A de INFRAESTRUTURA (a
 * loja fora do ar, o banco que piscou) sobe como erro: a fila tenta de novo, e a varredura retoma a ação se ela ficar parada.
 */
import {
  CreateDraftProductPayload,
  PublishPagePayload,
  RevertPagePayload,
} from '@homefy/contracts/proposals';
import { getKillswitch, parseDbError, raiseKillswitch, type Pool } from '@homefy/db';
import { sanitizeHtml, textRuns } from '@homefy/html';
import {
  evaluate,
  judgeExecution,
  type Decision,
  type FactSnapshot,
  type FactValue,
  type PolicyConfig,
  type ReleasedBy,
} from '@homefy/policy';
import type { CatalogProduct, ShopifyReader } from '../connectors/shopify/reader';
import { isShopifyError } from '../connectors/shopify/errors';
import type { ShopifyWriter } from '../connectors/shopify/writer';
import { noopLogger, type Logger } from '../lib/logger';
import { loadSnapshot, pageMatchesShopify, type StoredProposal } from '../policy/facts';
import { requestDecision } from '../policy/stored';
import {
  applyUpdate,
  divergences,
  fieldsHash,
  fieldsOfProduct,
  fieldsOfSnapshot,
  type PageFields,
  type PageUpdate,
} from './content';
import {
  draftRecord,
  draftTag,
  parseDraftRecord,
  parseRestoreRecord,
  restoreRecord,
  type FailureCode,
} from './records';
import {
  correlationOf,
  countResume,
  findAction,
  findActionByProposal,
  findWork,
  finishFailed,
  finishSucceeded,
  loadPage,
  loadProposal,
  loadSnapshotRow,
  localProduct,
  mirrorGid,
  recordRollback,
  saveSnapshot,
  startAction,
  wasApproved,
  type ActionRow,
  type Cause,
  type PageContent,
} from './store';

export const ACTION_PUBLISH = 'shopify.publish_page';
export const ACTION_UPDATE_DESCRIPTION = 'shopify.update_description';
export const ACTION_REVERT = 'shopify.revert_page';
/** Criar o produto na loja como RASCUNHO (ADR-059, RECONCILIATION G-202). */
export const ACTION_CREATE_DRAFT = 'shopify.create_draft_product';
/** As ações que o X1 cumpre. */
export const X1_ACTIONS: readonly string[] = [
  ACTION_PUBLISH,
  ACTION_UPDATE_DESCRIPTION,
  ACTION_REVERT,
  ACTION_CREATE_DRAFT,
];

export const DEFAULT_STALE_SECONDS = 300;
export const DEFAULT_MAX_RESUMES = 3;

export type IgnoredReason =
  | 'not_found'
  | 'not_x1'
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

export interface X1Options {
  /** O pool do papel `executor_rw`. */
  pool: Pool;
  /** Lê a loja com o token de LEITURA: a releitura que confere a escrita é independente do token que escreveu. */
  reader: ShopifyReader;
  /** Escreve com o token de ESCRITA (só este processo o tem, INV-001). */
  writer: ShopifyWriter;
  policy: PolicyConfig;
  logger?: Logger;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
  /** Uma ação `started` parada há mais que isto (pelo relógio do banco) é retomada. Padrão: 300 s. */
  staleSeconds?: number;
  /** Quantas retomadas uma ação aguenta antes de terminar `failed` (uma ação que trava sempre no mesmo ponto). Padrão: 3. */
  maxResumes?: number;
  /** O "agora" dos fatos de política (ofertas e calendário são datas da loja). */
  clock?: () => Date;
  /** Quem monta o retrato dos fatos; os testes trocam. */
  loadFacts?: typeof loadSnapshot;
  /** O fornecedor (`vendor`) do rascunho criado (ADR-059; `SHOPIFY_DRAFT_VENDOR`). `null` = a Shopify usa o nome da loja. */
  draftVendor?: string | null;
}

/** Uma recusa do TRABALHO: a ação termina `failed` com este texto e não se repete sozinha. */
class Refusal extends Error {
  readonly code: FailureCode;
  readonly response: Record<string, unknown>;
  readonly restoredSnapshotId: string | undefined;

  constructor(
    code: FailureCode,
    message: string,
    options: { response?: Record<string, unknown>; restoredSnapshotId?: string } = {},
  ) {
    super(message);
    this.name = 'Refusal';
    this.code = code;
    this.response = options.response ?? {};
    this.restoredSnapshotId = options.restoredSnapshotId;
  }
}

interface Ctx {
  proposal: StoredProposal;
  action: ActionRow;
  cause: Cause;
  /** A ação já tinha começado antes (varredura). */
  resume: boolean;
  releasedBy: ReleasedBy;
  /** O que a execução foi descobrindo (reavaliação, verificação): vai para `actions.response`. */
  notes: Record<string, unknown>;
}

interface Success {
  response: Record<string, unknown>;
  rollback: Record<string, unknown>;
  externalRef: string;
  published: { productId: string; artifactId: string; snapshotId: string } | null;
  reverts?: { actionId: string; proposalId: string; snapshotId: string };
}

const STATUS_PT: Record<string, string> = {
  ACTIVE: 'à venda (ativo)',
  DRAFT: 'em rascunho',
  ARCHIVED: 'arquivado',
};

/** Texto para o dono: o conteúdo que veio da loja nunca entra aqui, só rótulos nossos (INV-004). */
const FIELD_PT: Record<string, string> = {
  descriptionHtml: 'a descrição',
  'seo.title': 'o título do SEO',
  'seo.description': 'a descrição do SEO',
};
const fieldsPt = (names: readonly string[]): string =>
  names.map((n) => FIELD_PT[n] ?? n).join(', ');

export class X1Executor {
  readonly #pool: Pool;
  readonly #reader: ShopifyReader;
  readonly #writer: ShopifyWriter;
  readonly #policy: PolicyConfig;
  readonly #log: Logger;
  readonly #root: string | undefined;
  readonly #staleSeconds: number;
  readonly #maxResumes: number;
  readonly #clock: () => Date;
  readonly #loadFacts: typeof loadSnapshot;
  readonly #draftVendor: string | null;

  constructor(options: X1Options) {
    this.#pool = options.pool;
    this.#reader = options.reader;
    this.#writer = options.writer;
    this.#policy = options.policy;
    this.#log = options.logger ?? noopLogger;
    this.#root = options.root;
    this.#staleSeconds = options.staleSeconds ?? DEFAULT_STALE_SECONDS;
    this.#maxResumes = options.maxResumes ?? DEFAULT_MAX_RESUMES;
    this.#clock = options.clock ?? (() => new Date());
    this.#loadFacts = options.loadFacts ?? loadSnapshot;
    this.#draftVendor = options.draftVendor ?? null;
  }

  handles(actionType: string): boolean {
    return X1_ACTIONS.includes(actionType);
  }

  /** O que a varredura enfileira: propostas liberadas sem ação e ações paradas. */
  pending(limit: number): Promise<string[]> {
    return findWork(this.#pool, {
      actionTypes: X1_ACTIONS,
      staleSeconds: this.#staleSeconds,
      limit,
    });
  }

  /**
   * Cumpre uma proposta liberada. Idempotente e seguro com várias chamadas ao mesmo tempo: uma trava do banco (por proposta)
   * deixa só uma executar, e `mark_proposal` deixa só uma começar. `eventId` é o evento que acordou o executor (a causa).
   */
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
    const key = `x1:${proposalId}`;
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

  async #run(proposalId: string, eventId: string | null): Promise<Outcome> {
    const proposal = await loadProposal(this.#pool, proposalId);
    if (!proposal) return { kind: 'ignored', reason: 'not_found' };
    if (!this.handles(proposal.actionType)) return { kind: 'ignored', reason: 'not_x1' };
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
      {
        proposalId: proposal.id,
        actionId: action.id,
        retomada: resumes,
        parada: Math.round(action.ageSeconds),
      },
      'ação parada: retomando de onde ficou',
    );
    if (resumes > this.#maxResumes) {
      return this.#fail(
        ctx,
        new Refusal(
          'stuck',
          `A execução travou ${resumes - 1} vezes no mesmo ponto e foi encerrada. Confira a página do produto na Shopify antes de propor de novo.`,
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
      done =
        proposal.actionType === ACTION_REVERT
          ? await this.#revert(ctx)
          : proposal.actionType === ACTION_CREATE_DRAFT
            ? await this.#createDraft(ctx)
            : await this.#write(ctx);
    } catch (error) {
      if (error instanceof Refusal) return this.#fail(ctx, error);
      throw error; // infraestrutura: a fila tenta de novo, e a varredura retoma a ação se ela ficar parada
    }
    await finishSucceeded(this.#pool, {
      actionId: action.id,
      proposalId: proposal.id,
      cause,
      response: { ...ctx.notes, ...done.response },
      rollback: done.rollback,
      externalRef: done.externalRef,
      published: done.published,
      ...(done.reverts ? { reverts: done.reverts } : {}),
    });
    this.#log.info(
      { proposalId: proposal.id, actionId: action.id, action: proposal.actionType },
      'ação concluída e conferida na loja',
    );
    return { kind: 'succeeded', actionId: action.id };
  }

  async #fail(ctx: Ctx, refusal: Refusal): Promise<Outcome> {
    const { proposal, action, cause } = ctx;
    const concluded = await finishFailed(this.#pool, {
      actionId: action.id,
      proposalId: proposal.id,
      cause,
      message: refusal.message,
      response: {
        ...ctx.notes,
        ...refusal.response,
        failure: { code: refusal.code, message: refusal.message },
      },
      ...(refusal.restoredSnapshotId ? { restoredSnapshotId: refusal.restoredSnapshotId } : {}),
    });
    this.#log.warn(
      { proposalId: proposal.id, actionId: action.id, motivo: refusal.code },
      'ação terminou sem escrever o que foi pedido',
    );
    return concluded
      ? { kind: 'failed', actionId: action.id, code: refusal.code, message: refusal.message }
      : { kind: 'ignored', reason: 'already_done' };
  }

  // --- Publicar e atualizar a descrição ------------------------------------------------------------------------------

  async #write(ctx: Ctx): Promise<Success> {
    const { proposal } = ctx;
    const payload = PublishPagePayload.safeParse(proposal.payload);
    const gid = typeof proposal.target.shopifyGid === 'string' ? proposal.target.shopifyGid : null;
    if (!payload.success || proposal.target.productId !== payload.data.productId) {
      throw new Refusal(
        'bad_proposal',
        'A proposta não tem alvo ou conteúdo legível; nada foi escrito.',
      );
    }
    const { productId, htmlArtifactId } = payload.data;
    if (gid === null) {
      // ADR-059: o motor propõe `shopify.create_draft_product` ANTES da página quando o produto não existe na loja. Chegar aqui
      // sem endereço é um caso inesperado (proposta antiga, criada antes dessa regra): não escreve.
      throw new Refusal(
        'no_gid',
        'O produto ainda não existe na Shopify e esta proposta não é a de criar o rascunho; nada foi escrito. Repita a execução do produto: o Alfred propõe criar o rascunho primeiro.',
      );
    }
    if ((await mirrorGid(this.#pool, productId)) !== gid) {
      throw new Refusal(
        'target_changed',
        'O endereço do produto na Shopify mudou depois que a proposta foi criada; nada foi escrito.',
      );
    }

    const { page, update } = await this.#approvedPage(productId, htmlArtifactId);

    // A loja, ao vivo.
    const live = await this.#reader.product(gid);
    if (!live) {
      throw new Refusal(
        'product_missing',
        'A Shopify não conhece mais este produto; nada foi escrito.',
      );
    }
    const needed = proposal.actionType === ACTION_PUBLISH ? 'ACTIVE' : 'DRAFT';
    if (live.status !== needed) {
      throw new Refusal(
        'state_mismatch',
        `O produto está ${STATUS_PT[live.status] ?? live.status} na loja, mas esta proposta supõe que ele esteja ${STATUS_PT[needed]}. Proponha de novo; nada foi escrito.`,
      );
    }
    const liveFields = fieldsOfProduct(live);

    // O estado de antes: o do snapshot que uma tentativa anterior já gravou, ou o que a loja tem agora.
    const recorded = parseRestoreRecord(ctx.action.rollback);
    let snapshotId = recorded?.snapshotId ?? null;
    let before = liveFields;
    if (recorded) {
      const snapshot = await loadSnapshotRow(this.#pool, recorded.snapshotId);
      if (!snapshot) {
        throw new Refusal(
          'snapshot_missing',
          'O snapshot desta ação não existe; não sei o estado de antes e não escrevi nada.',
        );
      }
      before = fieldsOfSnapshot(snapshot.payload);
    }
    const after = applyUpdate(before, update);

    const written = fieldsHash(liveFields) === fieldsHash(after);
    if (recorded && !written && fieldsHash(liveFields) !== fieldsHash(before)) {
      throw new Refusal(
        'drift',
        'A página mudou na loja depois que esta ação começou e não é nem a de antes nem a pedida. Para não apagar trabalho seu, não escrevi nada; confira a Shopify.',
      );
    }

    if (!(recorded && written)) {
      // Antes de qualquer escrita (ou do "a loja já está como pedido"): a política de agora e o kill switch de agora. Só quem
      // já tinha começado a escrever e terminou (retomada depois da escrita) não precisa: a escrita aconteceu sob a política de então.
      await this.#reevaluate(ctx, {
        'product.page_matches_shopify': pageMatchesShopify(
          textRuns(page.html).map((r) => r.text),
          { shopifyGid: gid, removed: false, prices: live.variants.map((v) => v.priceCents) },
        ),
      });
      await this.#assertNotFrozen();
    }
    if (!recorded && written) ctx.notes.noop = true;
    if (snapshotId === null) {
      snapshotId = await saveSnapshot(this.#pool, {
        productId,
        payload: live.snapshot,
        contentHash: live.contentHash,
      });
      await recordRollback(this.#pool, ctx.action.id, restoreRecord(snapshotId, gid, null));
    }

    let confirmed: CatalogProduct = live;
    if (!written) {
      await this.#perform(gid, update, after);
      const reread = await this.#reader.product(gid);
      if (!reread) {
        throw new Refusal(
          'product_missing',
          'A Shopify deixou de conhecer o produto logo depois da escrita; confira a loja.',
        );
      }
      confirmed = reread;
    }

    const diff = divergences(fieldsOfProduct(confirmed), after);
    if (diff.length > 0) {
      ctx.notes.verification = { ok: false, diverges: diff };
      const restored = await this.#restore(gid, before);
      if (!restored) {
        await this.#freeze(
          `X1: a verificação da publicação falhou e a reversão automática também (produto ${gid})`,
          ctx.cause.correlationId,
        );
        throw new Refusal(
          'rollback_failed',
          `A loja não ficou como mandei (diverge em ${fieldsPt(diff)}) e a reversão automática também falhou. Confira a página do produto na Shopify. O kill switch subiu ao nível 3 até você olhar.`,
        );
      }
      throw new Refusal(
        'verification_failed',
        `A loja não ficou como mandei (diverge em ${fieldsPt(diff)}). Repus o estado de antes pelo snapshot ${snapshotId}; nada foi publicado.`,
        { restoredSnapshotId: snapshotId },
      );
    }

    const afterHash = fieldsHash(fieldsOfProduct(confirmed));
    return {
      response: {
        snapshotId,
        beforeHash: fieldsHash(before),
        afterHash,
        contentHash: confirmed.contentHash,
        shopifyUpdatedAt: confirmed.updatedAt,
        noop: ctx.notes.noop === true,
        verifiedAt: this.#clock().toISOString(),
      },
      rollback: restoreRecord(snapshotId, gid, afterHash),
      externalRef: gid,
      published: { productId, artifactId: htmlArtifactId, snapshotId },
    };
  }

  /**
   * A página: o HTML do artefato que o Auditor aprovou, e ele tem de sair EXATAMENTE como foi visto (INV-004, ADR-036 ponto 8).
   * Recusa (nada é escrito) se o artefato sumiu, não foi auditado ou o sanitizador mudaria algo.
   */
  async #approvedPage(
    productId: string,
    htmlArtifactId: string,
  ): Promise<{ page: PageContent; update: PageUpdate }> {
    const page = await loadPage(this.#pool, productId, htmlArtifactId);
    if (!page || (page.artifactStatus !== 'audited' && page.artifactStatus !== 'published')) {
      throw new Refusal(
        'artifact_missing',
        'A página desta proposta não existe mais, não bate com o contrato ou não foi aprovada pelo Auditor; nada foi escrito.',
      );
    }
    const clean = sanitizeHtml(page.html);
    if (clean.html !== page.html) {
      throw new Refusal(
        'html_changed',
        `O HTML desta proposta não é idêntico ao que o Auditor viu (o sanitizador mudaria ${clean.removals.length} ${clean.removals.length === 1 ? 'item' : 'itens'}); nada foi escrito.`,
      );
    }
    const update: PageUpdate = {
      descriptionHtml: page.html,
      ...(page.seo && (page.seo.title !== null || page.seo.description !== null)
        ? {
            seo: {
              ...(page.seo.title !== null ? { title: page.seo.title } : {}),
              ...(page.seo.description !== null ? { description: page.seo.description } : {}),
            },
          }
        : {}),
    };
    return { page, update };
  }

  // --- Criar o rascunho do produto (ADR-059, RECONCILIATION G-202) ----------------------------------------------------

  /**
   * Cria na loja, como RASCUNHO, um produto que só existe no Alfred. O mesmo laço, com três diferenças:
   *
   *  - criar NÃO é idempotente na Shopify, então a idempotência é uma PROCURA: o rascunho leva a etiqueta da proposta
   *    (`alfred-proposal-<id>`) e o executor pergunta à loja por ela antes de criar. Uma queda entre a criação e o registro
   *    acha o produto na retomada e só confere e conclui (como o X5 procura o job em vez de pagar duas vezes);
   *  - o `rollback` (INV-003) guarda a etiqueta e o GID; DESFAZER é manual: o Alfred nunca apaga um produto (INV-006), o dono
   *    remove o rascunho no admin da Shopify;
   *  - o endereço novo (GID) NÃO é gravado aqui (o executor não escreve em `products`): vai em `actions.external_ref` e o
   *    orquestrador o liga ao produto ao processar o `action.succeeded`.
   *
   * Vai só: título, HTML auditado, SEO, fornecedor da configuração e a etiqueta. Sem preço, variante, estoque, mídia ou canal
   * de venda; o estado `DRAFT` é fixo no escritor.
   */
  async #createDraft(ctx: Ctx): Promise<Success> {
    const { proposal } = ctx;
    const payload = CreateDraftProductPayload.safeParse(proposal.payload);
    if (!payload.success || proposal.target.productId !== payload.data.productId) {
      throw new Refusal(
        'bad_proposal',
        'A proposta não tem alvo ou conteúdo legível; nada foi criado.',
      );
    }
    const { productId, htmlArtifactId } = payload.data;
    const local = await localProduct(this.#pool, productId);
    if (!local || local.removed) {
      throw new Refusal(
        'product_missing',
        'O produto desta proposta não existe mais no Alfred; nada foi criado na loja.',
      );
    }
    const tag = draftTag(proposal.id);
    const recorded = parseDraftRecord(ctx.action.rollback);

    // A loja, ao vivo: o rascunho desta proposta já existe? (uma tentativa anterior criou e caiu antes de registrar)
    const found = await this.#reader.productGidsByTag(tag);
    if (found.length > 1) {
      throw new Refusal(
        'state_mismatch',
        `Há ${found.length} produtos na loja com a etiqueta desta proposta (${tag}). Não criei outro; confira na Shopify e remova o que sobrar.`,
      );
    }
    let gid: string | null = found[0] ?? null;
    if (gid !== null && !recorded) {
      throw new Refusal(
        'state_mismatch',
        `Já existe na loja um produto com a etiqueta desta proposta (${tag}) que esta ação não criou. Nada foi criado; confira na Shopify.`,
      );
    }
    if (local.shopifyGid !== null && local.shopifyGid !== gid) {
      // O espelho já tem endereço. Só vale se for o rascunho DESTA proposta (o sincronizador o ligou antes; a busca por
      // etiqueta pode estar atrasada): confere a etiqueta no próprio produto.
      const linked = recorded ? await this.#reader.product(local.shopifyGid) : null;
      if (gid !== null || !linked?.tags.includes(tag)) {
        throw new Refusal(
          'target_changed',
          'O produto já existe na Shopify (passou a ter endereço depois que a proposta foi criada); nada foi criado.',
        );
      }
      gid = local.shopifyGid;
    }

    const { update } = await this.#approvedPage(productId, htmlArtifactId);

    let created = false;
    if (gid === null) {
      // Antes de criar: a política de agora e o kill switch de agora (INV-002, INV-011).
      await this.#reevaluate(ctx, {});
      await this.#assertNotFrozen();
      // Como desfazer, ANTES do efeito (INV-003): a etiqueta já diz qual produto é; o GID entra quando a loja confirmar.
      if (!recorded) await recordRollback(this.#pool, ctx.action.id, draftRecord(tag, null));
      gid = await this.#performCreate(local.title, update, tag);
      created = true;
    }

    const live = await this.#reader.product(gid);
    if (!live) {
      throw new Refusal(
        'product_missing',
        'A Shopify não devolveu o rascunho logo depois de criá-lo; confira a loja antes de propor de novo.',
      );
    }
    if (created && live.status !== 'DRAFT') {
      // Não deveria acontecer (o escritor pede DRAFT e confere a resposta). Se acontecer, alguém precisa olhar a loja.
      await this.#freeze(
        `X1: o produto ${gid} nasceu fora de rascunho (${live.status})`,
        ctx.cause.correlationId,
      );
      throw new Refusal(
        'verification_failed',
        `O produto foi criado, mas a loja o mostra ${STATUS_PT[live.status] ?? live.status}, não em rascunho. Confira na Shopify (${live.handle}). O kill switch subiu ao nível 3 até você olhar.`,
      );
    }
    // A descrição pode ter sido reformatada pela loja: quem confere a página com rigor é a ação de descrição, que vem depois.
    const liveFields = fieldsOfProduct(live);
    const diverges = divergences(liveFields, applyUpdate(liveFields, update));
    if (diverges.length > 0) ctx.notes.contentDiverges = diverges;

    return {
      response: {
        productGid: gid,
        handle: live.handle,
        status: live.status,
        tag,
        created,
        contentHash: live.contentHash,
        shopifyUpdatedAt: live.updatedAt,
        verifiedAt: this.#clock().toISOString(),
      },
      rollback: draftRecord(tag, gid),
      externalRef: gid,
      published: null,
    };
  }

  /**
   * A criação. Uma tentativa só (o escritor não repete). Um erro que não seja recusa de negócio pode ter criado mesmo assim:
   * procura pela etiqueta antes de decidir.
   */
  async #performCreate(title: string, update: PageUpdate, tag: string): Promise<string> {
    try {
      const created = await this.#writer.createDraftProduct({
        title: title.trim().slice(0, 255),
        descriptionHtml: update.descriptionHtml,
        ...(update.seo ? { seo: update.seo } : {}),
        ...(this.#draftVendor !== null ? { vendor: this.#draftVendor } : {}),
        tags: [tag],
      });
      return created.gid;
    } catch (error) {
      if (!isShopifyError(error)) throw error;
      if (error.code === 'shopify.user_errors') {
        throw new Refusal('shopify_refused', `${error.message}. Nada foi criado na loja.`);
      }
      const maybe = await this.#reader.productGidsByTag(tag);
      if (maybe.length === 1) return maybe[0] as string; // criou mesmo assim
      if (error.retryable) throw error;
      throw new Refusal(
        'shopify_error',
        `A Shopify não aceitou a criação do rascunho (${error.code}); nada foi criado.`,
      );
    }
  }

  /** A escrita. Um erro da loja que não seja recusa de negócio pode ter gravado mesmo assim: relê antes de decidir o que fazer. */
  async #perform(gid: string, update: PageUpdate, after: PageFields): Promise<void> {
    try {
      await this.#writer.updateProductContent({
        gid,
        descriptionHtml: update.descriptionHtml,
        ...(update.seo ? { seo: update.seo } : {}),
      });
    } catch (error) {
      if (!isShopifyError(error)) throw error;
      if (error.code === 'shopify.user_errors') {
        // A mutação é atômica: com `userErrors` nada foi gravado. A mensagem da loja é dado externo e já vem truncada (INV-004).
        throw new Refusal('shopify_refused', `${error.message}. Nada mudou na loja.`);
      }
      const maybe = await this.#reader.product(gid);
      if (maybe && divergences(fieldsOfProduct(maybe), after).length === 0) return; // gravou mesmo assim
      if (error.retryable) throw error;
      throw new Refusal(
        'shopify_error',
        `A Shopify não aceitou a gravação (${error.code}); a loja continua como estava.`,
      );
    }
  }

  /** Repõe o estado de antes e confere pela releitura. Nunca lança: o chamador decide o que fazer se não deu. */
  async #restore(gid: string, before: PageFields): Promise<boolean> {
    try {
      await this.#writer.updateProductContent({
        gid,
        descriptionHtml: before.descriptionHtml,
        seo: { title: before.seoTitle, description: before.seoDescription },
      });
      const back = await this.#reader.product(gid);
      return back !== null && divergences(fieldsOfProduct(back), before).length === 0;
    } catch (error) {
      this.#log.error({ err: error, produto: gid }, 'a reposição do estado de antes falhou');
      return false;
    }
  }

  // --- Reverter ----------------------------------------------------------------------------------------------------

  async #revert(ctx: Ctx): Promise<Success> {
    const { proposal } = ctx;
    const payload = RevertPagePayload.safeParse(proposal.payload);
    const productId = proposal.target.productId;
    const gid = typeof proposal.target.shopifyGid === 'string' ? proposal.target.shopifyGid : null;
    if (!payload.success || typeof productId !== 'string' || gid === null) {
      throw new Refusal(
        'bad_proposal',
        'A proposta de reverter não tem alvo ou ação legível; nada foi escrito.',
      );
    }
    const { actionId, force } = payload.data;

    // O que se desfaz: uma ação bem-sucedida DESTE produto, com o caminho de volta registrado.
    const original = await findAction(this.#pool, actionId);
    const originalProposal = original ? await loadProposal(this.#pool, original.proposalId) : null;
    if (!original || !originalProposal || originalProposal.target.productId !== productId) {
      throw new Refusal(
        'not_revertible',
        'A ação que se pediu para desfazer não existe ou é de outro produto; nada foi escrito.',
      );
    }
    if (original.status !== 'succeeded') {
      throw new Refusal(
        'not_revertible',
        'Só uma ação bem-sucedida pode ser revertida; nada foi escrito.',
      );
    }
    const restore = parseRestoreRecord(original.rollback);
    if (!restore) {
      throw new Refusal(
        'not_revertible',
        'Esta ação não guardou como ser desfeita; nada foi escrito.',
      );
    }
    const snapshot = await loadSnapshotRow(this.#pool, restore.snapshotId);
    if (!snapshot) {
      throw new Refusal(
        'snapshot_missing',
        'O snapshot que guardava o estado de antes não existe; não reverti nada.',
      );
    }
    const before = fieldsOfSnapshot(snapshot.payload);

    const live = await this.#reader.product(gid);
    if (!live) {
      throw new Refusal(
        'product_missing',
        'A Shopify não conhece mais este produto; nada foi escrito.',
      );
    }
    const liveFields = fieldsOfProduct(live);

    // O estado de antes da PRÓPRIA reversão (o "desfazer do desfazer"): o de uma tentativa anterior, ou o de agora.
    const own = parseRestoreRecord(ctx.action.rollback);
    let ownSnapshotId = own?.snapshotId ?? null;
    let ownBefore = liveFields;
    if (own) {
      const ownSnapshot = await loadSnapshotRow(this.#pool, own.snapshotId);
      if (!ownSnapshot) {
        throw new Refusal(
          'snapshot_missing',
          'O snapshot desta reversão não existe; não sei o estado de antes e não escrevi nada.',
        );
      }
      ownBefore = fieldsOfSnapshot(ownSnapshot.payload);
    }

    // Já está como era (alguém repôs à mão, ou uma tentativa anterior escreveu e caiu antes de concluir): não há o que escrever.
    const written = fieldsHash(liveFields) === fieldsHash(before);
    if (!written) {
      if (own) {
        if (fieldsHash(liveFields) !== fieldsHash(ownBefore) && !force) {
          throw new Refusal('drift', DRIFT_TEXT);
        }
      } else if (
        !force &&
        restore.afterHash !== null &&
        fieldsHash(liveFields) !== restore.afterHash
      ) {
        // INV-006: alguém editou a página depois do Alfred. Só segue com a segunda confirmação do dono (`force`).
        throw new Refusal('drift', DRIFT_TEXT);
      }
    }
    if (!(own && written)) {
      // Antes de qualquer escrita (ou do "já está como era"): a política de agora e o kill switch de agora.
      await this.#reevaluate(ctx, {});
      await this.#assertNotFrozen();
    }
    if (!own && written) ctx.notes.noop = true;

    if (ownSnapshotId === null) {
      ownSnapshotId = await saveSnapshot(this.#pool, {
        productId,
        payload: live.snapshot,
        contentHash: live.contentHash,
      });
      await recordRollback(
        this.#pool,
        ctx.action.id,
        restoreRecord(ownSnapshotId, gid, fieldsHash(before)),
      );
    }

    let confirmed: CatalogProduct = live;
    if (!written) {
      await this.#perform(
        gid,
        {
          descriptionHtml: before.descriptionHtml,
          seo: { title: before.seoTitle, description: before.seoDescription },
        },
        before,
      );
      const reread = await this.#reader.product(gid);
      if (!reread) {
        throw new Refusal(
          'product_missing',
          'A Shopify deixou de conhecer o produto logo depois da reversão; confira a loja.',
        );
      }
      confirmed = reread;
    }

    const diff = divergences(fieldsOfProduct(confirmed), before);
    if (diff.length > 0) {
      ctx.notes.verification = { ok: false, diverges: diff };
      // A reversão não deu certo: devolve a loja ao que tinha antes dela, para não deixar a página num meio-termo.
      const undone = await this.#restore(gid, ownBefore);
      if (!undone) {
        await this.#freeze(
          `X1: a reversão não bateu na releitura e desfazê-la também falhou (produto ${gid})`,
          ctx.cause.correlationId,
        );
        throw new Refusal(
          'rollback_failed',
          `A reversão não deixou a loja como era (diverge em ${fieldsPt(diff)}) e voltar atrás também falhou. Confira a página do produto na Shopify. O kill switch subiu ao nível 3 até você olhar.`,
        );
      }
      throw new Refusal(
        'verification_failed',
        `A reversão não deixou a loja como era (diverge em ${fieldsPt(diff)}). A página continua como estava antes de tentar.`,
      );
    }

    const afterHash = fieldsHash(fieldsOfProduct(confirmed));
    return {
      response: {
        revertsActionId: original.id,
        restoredSnapshotId: restore.snapshotId,
        snapshotId: ownSnapshotId,
        forced: force,
        afterHash,
        contentHash: confirmed.contentHash,
        shopifyUpdatedAt: confirmed.updatedAt,
        noop: ctx.notes.noop === true,
        verifiedAt: this.#clock().toISOString(),
      },
      rollback: restoreRecord(ownSnapshotId, gid, afterHash),
      externalRef: gid,
      published: null,
      reverts: {
        actionId: original.id,
        proposalId: original.proposalId,
        snapshotId: restore.snapshotId,
      },
    };
  }

  // --- Reavaliação e kill switch ------------------------------------------------------------------------------------

  /**
   * INV-002: a política roda DE NOVO no instante da execução, com os fatos de agora (os do banco e os lidos ao vivo da loja).
   * Liberada pela política, ela precisa continuar liberando; aprovada pelo dono, nenhuma condição nova pode ter passado a falhar.
   * `live` substitui os fatos que o banco só conhece pelo espelho (um fato `null` some: sem dado, a condição não vale, G-50).
   */
  async #reevaluate(ctx: Ctx, live: Record<string, FactValue | null>): Promise<void> {
    const { proposal } = ctx;
    const loaded = await this.#loadFacts(this.#pool, proposal, {
      now: this.#clock(),
      root: this.#root,
    });
    const facts: Record<string, FactValue | undefined> = { ...loaded.facts };
    for (const [key, value] of Object.entries(live)) {
      if (value === null) delete facts[key];
      else facts[key] = value;
    }
    const snapshot: FactSnapshot = { ...loaded, facts };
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
      throw new Refusal('policy_changed', `${judgement.reason} Nada foi escrito na loja.`);
    }
  }

  /** Imediatamente antes de agir, o kill switch é lido de novo (§14.3): nível 3 não escreve (INV-011). */
  async #assertNotFrozen(): Promise<void> {
    const { level } = await getKillswitch(this.#pool);
    if (level >= 3) {
      throw new Refusal(
        'killswitch',
        'O kill switch está no nível 3 (congelado): nada foi escrito na loja. Depois de liberá-lo, o Alfred precisa propor de novo.',
      );
    }
  }

  /** Um estado desconhecido na loja: reduzir risco é permitido ao executor (sobe, nunca desce). */
  async #freeze(reason: string, correlationId: string): Promise<void> {
    try {
      await raiseKillswitch(this.#pool, {
        level: 3,
        reason,
        actor: 'executor:X1',
        correlationId,
      });
    } catch (error) {
      this.#log.error(
        { err: error },
        'não consegui subir o kill switch depois de uma reversão que falhou',
      );
    }
  }
}

const DRIFT_TEXT =
  'A página foi editada na loja depois da publicação. Para não apagar trabalho seu, não reverti. Se quiser sobrescrever mesmo assim, confirme de novo no Jarvis (forçar).';

/** O que o banco diz com `mark_proposal` e a inserção da ação: nada disso é falha do trabalho, e nenhuma ação nasce. */
const IGNORED_BY_TAG: Record<string, IgnoredReason> = {
  PROPOSAL_NOT_RELEASED: 'not_released',
  PROPOSAL_WITHOUT_ALLOW: 'not_released',
  PROPOSAL_WITHOUT_APPROVAL: 'not_released',
  PROPOSAL_EXPIRED: 'expired',
  PROPOSAL_DENIED: 'denied',
  KILLSWITCH_FROZEN: 'frozen',
};
