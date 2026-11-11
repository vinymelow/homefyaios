/**
 * O sincronizador do catálogo (T-102 e T-104; IMPLEMENTATION.md §10.2 e ADR-032): lê a Shopify com o token de LEITURA e
 * mantém o ESPELHO no banco. Roda no `alfred-scheduler`, como `scheduler_rw`: escreve só as colunas de espelho, nunca o
 * estágio, o custo ou o fornecedor (privilégio por coluna), e nunca apaga nada (INV-006).
 *
 * Três portas de entrada, a mesma lógica:
 *  - `run('full')`       a primeira carga (e qualquer recarga manual);
 *  - `run('reconcile')`  a reconciliação noturna: relê TUDO e corrige o que um webhook perdido deixou para trás. O
 *                        resultado ("diferença zero") é o critério de aceitação do T-104;
 *  - `syncProduct(gid)`  um produto, quando a Shopify avisa que ele nasceu ou mudou.
 *
 * Garantias:
 *  - cada produto é gravado numa transação própria, junto dos eventos dele (se não está no Ledger, não aconteceu);
 *  - o que a Shopify devolve é dado não confiável: já chega validado (zod) e só vira coluna, nunca instrução (INV-004);
 *  - "sumiu da Shopify" só é decidido depois de ler o catálogo INTEIRO sem erro, e nunca em massa (proteção contra uma
 *    lista truncada, INV-011): o produto ganha `removed_at`, e volta sozinho se reaparecer;
 *  - uma sincronização por vez (trava de sessão do Postgres): duas instâncias do scheduler não se atropelam.
 */
import { proposalOfDraftTag } from '@homefy/contracts/proposals';
import { errorMessage, AppError, uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type PoolClient } from '@homefy/db';
import type { CatalogProduct, ShopifyReader } from '../../connectors/shopify/reader';
import { WEBHOOK_SLUGS, WEBHOOK_TOPICS, webhookPath } from '../../connectors/shopify/version';
import { emit } from '../../ledger/emit';
import { noopLogger, type Logger } from '../../lib/logger';
import { createScrubber, type Scrubber } from '../../lib/redact';
import { importReason, initialStage } from './stage';

export type SyncKind = 'full' | 'reconcile';
export type ProductOutcome = 'created' | 'updated' | 'unchanged' | 'removed' | 'absent';

export interface SyncDiff {
  created: number;
  updated: number;
  removed: number;
  unchanged: number;
}

export interface SyncResult extends SyncDiff {
  syncId: string;
  kind: SyncKind;
  correlationId: string;
  /** Quantos produtos a Shopify listou. */
  productsSeen: number;
  /** Quantos produtos ativos (não removidos) o espelho tem depois da sincronização. */
  productsTotal: number;
  /** Tópicos de webhook que o app da Shopify NÃO entrega ao Alfred (vazio = todos assinados). */
  missingWebhooks: string[];
}

export interface SyncContext {
  /** O fluxo do evento que originou isto (ex.: o `correlation_id` do webhook). */
  correlationId?: string;
  /** O evento que causou isto. */
  causationId?: string;
}

/** Já existe uma sincronização completa rodando (em outro processo ou neste). Não é falha: a que roda já basta. */
export class SyncBusyError extends AppError {
  constructor() {
    super('conflict', 'catalog.sync_busy', 'já existe uma sincronização do catálogo em andamento');
  }
}

/** A sincronização leu a Shopify, mas recusou marcar remoções porque a lista veio suspeita (INV-011). */
export class SyncRefusedError extends AppError {
  constructor(message: string, details: Record<string, unknown>) {
    super('invariant', 'catalog.removal_guard', message, { details });
  }
}

export interface CatalogSyncOptions {
  /** Pool do papel `scheduler_rw`. */
  pool: Pool;
  reader: ShopifyReader;
  logger?: Logger;
  /** Relógio do espelho (`synced_at`, `removed_at`). Os testes passam um fixo. */
  clock?: () => Date;
  /** Acima desta fração de produtos sumindo de uma vez, nenhuma remoção é marcada. */
  maxRemovedRatio?: number;
  /** Segredos de configuração a remover de qualquer mensagem de erro que vá para o banco ou para o Ledger. */
  secrets?: readonly string[];
}

/** A trava que serializa as sincronizações completas (par de inteiros: "homefy", "catálogo"). */
export const SYNC_LOCK = { class: 0x484d46, id: 1 } as const;

/** Prefixo do `error` de uma sincronização encerrada porque o processo caiu no meio dela. */
const ABANDONED = 'abandonada:';

/** Componente que aparece em `health.degraded` / `health.recovered`. */
export const SYNC_COMPONENT = 'catalog-sync';

interface ApplyOptions {
  correlationId: string;
  causationId?: string | undefined;
  /** Tira um instantâneo (`nightly`) quando o conteúdo mudou em relação ao último. */
  snapshotChanges: boolean;
}

class RaceRetry extends Error {}

export class CatalogSync {
  readonly #pool: Pool;
  readonly #reader: ShopifyReader;
  readonly #log: Logger;
  readonly #clock: () => Date;
  readonly #maxRemovedRatio: number;
  readonly #scrub: Scrubber;

  constructor(options: CatalogSyncOptions) {
    this.#pool = options.pool;
    this.#reader = options.reader;
    this.#log = options.logger ?? noopLogger;
    this.#clock = options.clock ?? (() => new Date());
    this.#maxRemovedRatio = options.maxRemovedRatio ?? 0.5;
    this.#scrub = createScrubber(options.secrets);
  }

  // --- Sincronização completa e reconciliação ------------------------------------------------------

  async run(kind: SyncKind, context: SyncContext = {}): Promise<SyncResult> {
    const lock = await this.#pool.connect();
    let locked = false;
    let broken = false;
    try {
      const { rows } = await lock.query<{ ok: boolean }>(
        'SELECT pg_try_advisory_lock($1, $2) AS ok',
        [SYNC_LOCK.class, SYNC_LOCK.id],
      );
      if (rows[0]?.ok !== true) throw new SyncBusyError();
      locked = true;
      return await this.#runLocked(kind, context);
    } finally {
      if (locked) {
        await lock
          .query('SELECT pg_advisory_unlock($1, $2)', [SYNC_LOCK.class, SYNC_LOCK.id])
          .catch(() => (broken = true));
      }
      lock.release(broken ? true : undefined);
    }
  }

  async #runLocked(kind: SyncKind, context: SyncContext): Promise<SyncResult> {
    const syncId = uuidv7();
    const correlationId = context.correlationId ?? uuidv7();
    const startedAt = this.#clock();
    await this.#reapAbandoned();
    const previous = await this.#previousStatus();
    await this.#pool.query(
      `INSERT INTO catalog_syncs (id, kind, status, started_at, correlation_id)
       VALUES ($1, $2, 'running', $3, $4)`,
      [syncId, kind, startedAt, correlationId],
    );
    this.#log.info({ syncId, kind }, 'sincronização do catálogo começou');

    try {
      await this.#reader.shop(); // loja certa, em dólar e com token só de leitura (INV-001, INV-010)

      const seen = new Set<string>();
      const diff: SyncDiff = { created: 0, updated: 0, removed: 0, unchanged: 0 };
      for await (const product of this.#reader.products()) {
        seen.add(product.gid);
        const outcome = await this.#apply(product, {
          correlationId,
          causationId: context.causationId,
          snapshotChanges: true,
        });
        diff[outcome] += 1;
      }
      // Só aqui, com o catálogo inteiro lido sem erro, é possível dizer o que sumiu.
      diff.removed = await this.#markRemoved(seen, startedAt);
      const missingWebhooks = await this.#checkWebhooks(correlationId);

      const productsTotal = await this.#activeCount();
      const result: SyncResult = {
        ...diff,
        syncId,
        kind,
        correlationId,
        productsSeen: seen.size,
        productsTotal,
        missingWebhooks,
      };
      await this.#finish(result, previous, context);
      this.#log.info({ ...result }, 'sincronização do catálogo terminou');
      return result;
    } catch (error) {
      await this.#fail(syncId, kind, previous, error, correlationId, context);
      throw error;
    }
  }

  /** Como terminou a última sincronização que de fato terminou (as abandonadas por queda do processo não contam). */
  async #previousStatus(): Promise<'succeeded' | 'failed' | null> {
    const { rows } = await this.#pool.query<{ status: 'succeeded' | 'failed' }>(
      `SELECT status FROM catalog_syncs
        WHERE status IN ('succeeded', 'failed') AND (error IS NULL OR error NOT LIKE $1)
        ORDER BY started_at DESC, id DESC LIMIT 1`,
      [`${ABANDONED}%`],
    );
    return rows[0]?.status ?? null;
  }

  /**
   * Com a trava na mão, nenhuma outra sincronização está rodando: uma linha ainda `running` é de um processo que caiu no
   * meio. Fecha-a como falha, para o histórico dizer a verdade (se não está registrado, não aconteceu).
   */
  async #reapAbandoned(): Promise<void> {
    const { rowCount } = await this.#pool.query(
      `UPDATE catalog_syncs SET status = 'failed', finished_at = $1, error = $2 WHERE status = 'running'`,
      [this.#clock(), `${ABANDONED} o processo caiu no meio da sincronização`],
    );
    if (rowCount)
      this.#log.warn({ sincronizacoes: rowCount }, 'sincronizações abandonadas foram encerradas');
  }

  async #finish(
    r: SyncResult,
    previous: 'succeeded' | 'failed' | null,
    context: SyncContext,
  ): Promise<void> {
    await withTransaction(this.#pool, async (tx) => {
      await tx.query(
        `UPDATE catalog_syncs
            SET status = 'succeeded', finished_at = $2, products_seen = $3, created = $4, updated = $5, removed = $6
          WHERE id = $1`,
        [r.syncId, this.#clock(), r.productsSeen, r.created, r.updated, r.removed],
      );
      await emit(tx, {
        type: 'catalog.synced',
        subject: { type: 'catalog', id: `shopify:${r.kind}` },
        actor: 'system',
        payload: {
          productsTotal: r.productsTotal,
          diff: { created: r.created, updated: r.updated, removed: r.removed },
        },
        correlationId: r.correlationId,
        causationId: context.causationId ?? null,
        idempotencyKey: `catalog:synced:${r.syncId}`,
      });
      if (previous === 'failed') {
        await emit(tx, {
          type: 'health.recovered',
          subject: { type: 'component', id: SYNC_COMPONENT },
          actor: 'system',
          payload: {
            component: SYNC_COMPONENT,
            detail: 'a sincronização do catálogo voltou a funcionar',
          },
          correlationId: r.correlationId,
          idempotencyKey: `health:${SYNC_COMPONENT}:recovered:${r.syncId}`,
        });
      }
    });
  }

  async #fail(
    syncId: string,
    kind: SyncKind,
    previous: 'succeeded' | 'failed' | null,
    error: unknown,
    correlationId: string,
    context: SyncContext,
  ): Promise<void> {
    const detail = this.#scrub.text(errorMessage(error)).slice(0, 400);
    this.#log.error({ syncId, kind, motivo: detail }, 'sincronização do catálogo falhou');
    try {
      await withTransaction(this.#pool, async (tx) => {
        await tx.query(
          `UPDATE catalog_syncs SET status = 'failed', finished_at = $2, error = $3 WHERE id = $1`,
          [syncId, this.#clock(), detail],
        );
        // Um aviso por queda, não um por tentativa: só quando a anterior NÃO tinha falhado.
        if (previous !== 'failed') {
          await emit(tx, {
            type: 'health.degraded',
            subject: { type: 'component', id: SYNC_COMPONENT },
            actor: 'system',
            payload: { component: SYNC_COMPONENT, detail: detail.slice(0, 500) },
            correlationId,
            causationId: context.causationId ?? null,
            idempotencyKey: `health:${SYNC_COMPONENT}:degraded:${syncId}`,
          });
        }
      });
    } catch (bookkeeping) {
      // O erro original é o que importa; falhar ao registrá-lo não pode escondê-lo.
      this.#log.error(
        { err: bookkeeping, syncId },
        'não consegui registrar a falha da sincronização',
      );
    }
  }

  /**
   * Confere que a Shopify entrega ao Alfred os cinco webhooks que ele espera, cada um no caminho certo. Esquecer de
   * implantar as assinaturas é o defeito mais provável da primeira ida ao ar: a reconciliação cobre produtos e estoque
   * mesmo assim, mas pedidos e reembolsos só chegam por webhook. Não derruba a sincronização (é um aviso de saúde, um
   * por dia) e, se a Shopify não deixar listar as assinaturas, só registra no log.
   */
  async #checkWebhooks(correlationId: string): Promise<string[]> {
    let missing: string[];
    try {
      const subscriptions = await this.#reader.webhookSubscriptions();
      missing = WEBHOOK_SLUGS.filter(
        (slug) =>
          !subscriptions.some(
            (s) =>
              s.topic === WEBHOOK_TOPICS[slug].graphql &&
              s.callbackUrl !== null &&
              new URL(s.callbackUrl).pathname === webhookPath(slug),
          ),
      ).map((slug) => WEBHOOK_TOPICS[slug].graphql);
    } catch (error) {
      this.#log.warn(
        { motivo: this.#scrub.text(errorMessage(error)) },
        'não consegui conferir as assinaturas de webhook da Shopify',
      );
      return [];
    }
    if (missing.length === 0) return [];

    this.#log.warn({ ausentes: missing }, 'a Shopify não entrega todos os webhooks esperados');
    await emit(this.#pool, {
      type: 'health.degraded',
      subject: { type: 'component', id: 'shopify-webhooks' },
      actor: 'system',
      payload: {
        component: 'shopify-webhooks',
        detail: `assinaturas de webhook ausentes ou no caminho errado: ${missing.join(', ')}`.slice(
          0,
          500,
        ),
      },
      correlationId,
      // Um aviso por dia: a conferência roda toda noite, e o defeito costuma durar até alguém implantar as assinaturas.
      idempotencyKey: `health:shopify-webhooks:missing:${this.#clock().toISOString().slice(0, 10)}`,
    });
    return missing;
  }

  // --- Um produto -------------------------------------------------------------------------------

  /** Relê UM produto na Shopify e atualiza o espelho. É o que o webhook de produto dispara. */
  async syncProduct(
    gid: string,
    context: SyncContext = {},
  ): Promise<{ outcome: ProductOutcome; productId: string | null }> {
    const correlationId = context.correlationId ?? uuidv7();
    const product = await this.#reader.product(gid);
    let outcome: ProductOutcome;
    let productId: string | null;

    if (product === null) {
      const removed = await this.#removeByGid(gid);
      outcome = removed === null ? 'absent' : 'removed';
      productId = removed;
    } else {
      outcome = await this.#apply(product, {
        correlationId,
        causationId: context.causationId,
        snapshotChanges: false,
      });
      const { rows } = await this.#pool.query<{ id: string }>(
        'SELECT id FROM products WHERE shopify_gid = $1',
        [gid],
      );
      productId = rows[0]?.id ?? null;
    }

    if (outcome === 'created' || outcome === 'updated' || outcome === 'removed') {
      await emit(this.#pool, {
        type: 'catalog.synced',
        subject: { type: 'catalog', id: 'shopify:product' },
        actor: 'system',
        payload: {
          productsTotal: await this.#activeCount(),
          diff: {
            created: outcome === 'created' ? 1 : 0,
            updated: outcome === 'updated' ? 1 : 0,
            removed: outcome === 'removed' ? 1 : 0,
          },
        },
        correlationId,
        causationId: context.causationId ?? null,
        ...(context.causationId
          ? { idempotencyKey: `catalog:synced:product:${context.causationId}` }
          : {}),
      });
    }
    this.#log.info({ gid, outcome }, 'produto sincronizado');
    return { outcome, productId };
  }

  /** O webhook de estoque só diz qual item mudou: acha o produto dono dele e relê o produto. */
  async syncInventoryItem(
    inventoryItemGid: string,
    context: SyncContext = {},
  ): Promise<{ outcome: ProductOutcome; productId: string | null }> {
    const productGid = await this.#reader.productOfInventoryItem(inventoryItemGid);
    if (productGid === null) {
      this.#log.warn(
        { inventoryItemGid },
        'item de estoque sem produto na Shopify; nada a sincronizar',
      );
      return { outcome: 'absent', productId: null };
    }
    return this.syncProduct(productGid, context);
  }

  // --- Gravação -------------------------------------------------------------------------------------

  async #apply(
    product: CatalogProduct,
    options: ApplyOptions,
  ): Promise<'created' | 'updated' | 'unchanged'> {
    // Dois escritores do mesmo produto novo (webhook e sincronização completa): o que perde a corrida repete e cai no
    // caminho de atualização.
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await withTransaction(this.#pool, (tx) =>
          this.#applyInTransaction(tx, product, options),
        );
      } catch (error) {
        if (error instanceof RaceRetry && attempt < 3) continue;
        throw error;
      }
    }
  }

  async #applyInTransaction(
    tx: PoolClient,
    p: CatalogProduct,
    o: ApplyOptions,
  ): Promise<'created' | 'updated' | 'unchanged'> {
    const now = this.#clock();
    const { rows } = await tx.query<{
      id: string;
      content_hash: string | null;
      removed_at: Date | null;
    }>('SELECT id, content_hash, removed_at FROM products WHERE shopify_gid = $1 FOR UPDATE', [
      p.gid,
    ]);
    // ADR-059: um produto novo na loja com a etiqueta de uma proposta de rascunho É o produto do Alfred que pediu o rascunho:
    // liga-o em vez de criar uma segunda linha.
    const existing = rows[0] ?? (await this.#adoptDraft(tx, p));

    if (!existing) {
      const id = uuidv7();
      const stage = initialStage(p);
      const inserted = await tx.query(
        `INSERT INTO products
           (id, shopify_gid, handle, title, stage, price_cents, created_at, updated_at,
            shopify_status, product_type, vendor, tags, seo_title, seo_description, has_text, has_html, media_count,
            content_hash, shopify_created_at, shopify_updated_at, synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $7)
         ON CONFLICT (shopify_gid) DO NOTHING`,
        [
          id,
          p.gid,
          p.handle,
          p.title,
          stage,
          p.priceCents,
          now,
          p.status,
          p.productType,
          p.vendor,
          [...p.tags],
          p.seoTitle,
          p.seoDescription,
          p.hasText,
          p.hasHtml,
          p.mediaCount,
          p.contentHash,
          p.createdAt,
          p.updatedAt,
        ],
      );
      if (inserted.rowCount === 0) throw new RaceRetry();
      await this.#syncVariants(tx, id, p, now);
      await this.#snapshot(tx, id, p, 'initial');
      await emit(tx, {
        type: 'product.stage.changed',
        subject: { type: 'product', id },
        actor: 'system',
        payload: { from: null, to: stage, reason: importReason(p) },
        correlationId: o.correlationId,
        causationId: o.causationId ?? null,
        idempotencyKey: `product:imported:${p.gid}`,
      });
      return 'created';
    }

    if (existing.content_hash === p.contentHash && existing.removed_at === null) {
      await tx.query('UPDATE products SET synced_at = $2, shopify_updated_at = $3 WHERE id = $1', [
        existing.id,
        now,
        p.updatedAt,
      ]);
      if (o.snapshotChanges) await this.#snapshotIfChanged(tx, existing.id, p);
      return 'unchanged';
    }

    await tx.query(
      `UPDATE products
          SET handle = $2, title = $3, price_cents = $4, shopify_status = $5, product_type = $6, vendor = $7,
              tags = $8, seo_title = $9, seo_description = $10, has_text = $11, has_html = $12, media_count = $13,
              content_hash = $14, shopify_created_at = $15, shopify_updated_at = $16, synced_at = $17,
              removed_at = NULL, updated_at = $17
        WHERE id = $1`,
      [
        existing.id,
        p.handle,
        p.title,
        p.priceCents,
        p.status,
        p.productType,
        p.vendor,
        [...p.tags],
        p.seoTitle,
        p.seoDescription,
        p.hasText,
        p.hasHtml,
        p.mediaCount,
        p.contentHash,
        p.createdAt,
        p.updatedAt,
        now,
      ],
    );
    await this.#syncVariants(tx, existing.id, p, now);
    if (o.snapshotChanges) await this.#snapshotIfChanged(tx, existing.id, p);
    return 'updated';
  }

  /**
   * O rascunho que o X1 criou (ADR-059, RECONCILIATION G-202): o produto chega da loja com a etiqueta `alfred-proposal-<id>`. Se
   * essa proposta é mesmo a de criar um rascunho, está em execução ou executada, e o produto dela ainda não tem endereço, o
   * endereço é este. A etiqueta é dado da loja (INV-004): só vale com a proposta do NOSSO banco confirmando; qualquer dúvida,
   * o produto entra como um produto novo qualquer.
   */
  async #adoptDraft(
    tx: PoolClient,
    p: CatalogProduct,
  ): Promise<{ id: string; content_hash: string | null; removed_at: Date | null } | undefined> {
    const proposalIds = p.tags.flatMap((tag) => proposalOfDraftTag(tag) ?? []);
    if (proposalIds.length !== 1) return undefined;
    const { rows } = await tx.query<{
      id: string;
      content_hash: string | null;
      removed_at: Date | null;
    }>(
      `UPDATE products SET shopify_gid = $1
        WHERE shopify_gid IS NULL AND removed_at IS NULL
          AND id = (SELECT (target ->> 'productId')::uuid FROM proposals
                     WHERE id = $2 AND action_type = 'shopify.create_draft_product'
                       AND status::text IN ('executing', 'executed'))
    RETURNING id, content_hash, removed_at`,
      [p.gid, proposalIds[0]],
    );
    if (rows[0]) {
      this.#log.info(
        { produto: p.gid, productId: rows[0].id },
        'rascunho criado pelo Alfred ligado ao produto que o pediu',
      );
    }
    return rows[0];
  }

  async #syncVariants(
    tx: PoolClient,
    productId: string,
    p: CatalogProduct,
    now: Date,
  ): Promise<void> {
    const v = p.variants;
    if (v.length > 0) {
      await tx.query(
        `INSERT INTO product_variants
           (shopify_gid, product_id, sku, title, price_cents, inventory_qty, inventory_item_gid, synced_at)
         SELECT t.gid, $2::uuid, t.sku, t.title, t.price_cents, t.inventory_qty, t.inventory_item_gid, $7::timestamptz
           FROM unnest($1::text[], $3::text[], $4::text[], $5::bigint[], $6::int[], $8::text[])
                AS t(gid, sku, title, price_cents, inventory_qty, inventory_item_gid)
         ON CONFLICT (shopify_gid) DO UPDATE
           SET product_id = EXCLUDED.product_id, sku = EXCLUDED.sku, title = EXCLUDED.title,
               price_cents = EXCLUDED.price_cents, inventory_qty = EXCLUDED.inventory_qty,
               inventory_item_gid = EXCLUDED.inventory_item_gid, synced_at = EXCLUDED.synced_at,
               removed_at = NULL`,
        [
          v.map((x) => x.gid),
          productId,
          v.map((x) => x.sku),
          v.map((x) => x.title),
          v.map((x) => x.priceCents),
          v.map((x) => x.inventoryQuantity),
          now,
          v.map((x) => x.inventoryItemGid),
        ],
      );
    }
    // Variante que a Shopify não lista mais: marcada, nunca apagada.
    await tx.query(
      `UPDATE product_variants SET removed_at = $3
        WHERE product_id = $1 AND removed_at IS NULL AND shopify_gid <> ALL($2::text[])`,
      [productId, v.map((x) => x.gid), now],
    );
  }

  async #snapshot(
    tx: PoolClient,
    productId: string,
    p: CatalogProduct,
    reason: 'initial' | 'nightly',
  ): Promise<void> {
    await tx.query(
      `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [uuidv7(), productId, reason, JSON.stringify(p.snapshot), p.contentHash],
    );
  }

  /** Instantâneo só quando o conteúdo é diferente do último guardado: o histórico cresce com mudanças, não com noites. */
  async #snapshotIfChanged(tx: PoolClient, productId: string, p: CatalogProduct): Promise<void> {
    const { rows } = await tx.query<{ content_hash: string }>(
      `SELECT content_hash FROM shopify_snapshots WHERE product_id = $1
        ORDER BY taken_at DESC, id DESC LIMIT 1`,
      [productId],
    );
    const last = rows[0]?.content_hash;
    if (last === p.contentHash) return;
    await this.#snapshot(tx, productId, p, last === undefined ? 'initial' : 'nightly');
  }

  // --- Remoção suave -------------------------------------------------------------------------------

  async #activeCount(): Promise<number> {
    const { rows } = await this.#pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM products WHERE shopify_gid IS NOT NULL AND removed_at IS NULL',
    );
    return rows[0]?.n ?? 0;
  }

  /**
   * Marca como removidos os produtos que a Shopify não listou. Fora da lista ficam os que foram tocados desde o começo
   * desta sincronização (um webhook pode ter criado o produto no meio) e os que não têm GID (ainda não existem na loja).
   */
  async #markRemoved(seen: ReadonlySet<string>, startedAt: Date): Promise<number> {
    const { rows } = await this.#pool.query<{ id: string; shopify_gid: string }>(
      `SELECT id, shopify_gid FROM products
        WHERE shopify_gid IS NOT NULL AND removed_at IS NULL AND NOT (shopify_gid = ANY($1::text[]))
          AND (synced_at IS NULL OR synced_at < $2)`,
      [[...seen], startedAt],
    );
    if (rows.length === 0) return 0;

    const total = await this.#activeCount();
    const ratio = total === 0 ? 0 : rows.length / total;
    if (ratio > this.#maxRemovedRatio) {
      throw new SyncRefusedError(
        `a Shopify deixou de listar ${rows.length} de ${total} produtos (${Math.round(ratio * 100)}%): ` +
          'nenhuma remoção foi marcada. Se foi de propósito, ajuste CATALOG_MAX_REMOVED_RATIO',
        { missing: rows.length, total, ratio, limit: this.#maxRemovedRatio },
      );
    }

    const ids = rows.map((r) => r.id);
    const now = this.#clock();
    await withTransaction(this.#pool, async (tx) => {
      await tx.query(
        'UPDATE products SET removed_at = $2, updated_at = $2 WHERE id = ANY($1::uuid[])',
        [ids, now],
      );
      await tx.query(
        'UPDATE product_variants SET removed_at = $2 WHERE product_id = ANY($1::uuid[]) AND removed_at IS NULL',
        [ids, now],
      );
    });
    this.#log.warn(
      { produtos: rows.map((r) => r.shopify_gid) },
      'produtos que sumiram da Shopify marcados como removidos',
    );
    return ids.length;
  }

  /** A Shopify diz que ESTE produto não existe mais: marca como removido, se o espelho o tem. */
  async #removeByGid(gid: string): Promise<string | null> {
    return withTransaction(this.#pool, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        'SELECT id FROM products WHERE shopify_gid = $1 AND removed_at IS NULL FOR UPDATE',
        [gid],
      );
      const row = rows[0];
      if (!row) return null;
      const now = this.#clock();
      await tx.query('UPDATE products SET removed_at = $2, updated_at = $2 WHERE id = $1', [
        row.id,
        now,
      ]);
      await tx.query(
        'UPDATE product_variants SET removed_at = $2 WHERE product_id = $1 AND removed_at IS NULL',
        [row.id, now],
      );
      return row.id;
    });
  }
}
