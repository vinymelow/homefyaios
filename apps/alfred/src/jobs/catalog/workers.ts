/**
 * Os workers do catálogo (ADR-032: rodam no `alfred-scheduler`). Todo worker nasce de `defineWorker` (INV-014): com o kill
 * switch no nível 3, nenhum deles lê a Shopify nem grava o espelho; o job fica adiado, não perdido.
 *
 *  - `catalog.sync`            sincronização completa / reconciliação noturna (alimentada pelo agendador e pelo boot);
 *  - `catalog.product.sync`    um produto que a Shopify avisou que nasceu ou mudou (alimentada pelo despachante);
 *  - `catalog.inventory.sync`  o produto dono de um item de estoque que mudou (idem).
 * Os handlers são idempotentes: o pg-boss pode entregar um job duas vezes, e reler o produto na loja dá o mesmo resultado.
 */
import { parsePayload } from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import { InvariantError } from '@homefy/core';
import { noopLogger, type Logger } from '../../lib/logger';
import type { JobQueue } from '../../lib/queue';
import { defineWorker } from '../../lib/worker';
import { CATALOG_QUEUES } from './queues';
import { SyncBusyError, type CatalogSync, type SyncKind } from './sync';

/** O que o agendador diário e o boot enfileiram em `catalog.sync`. */
export interface SyncJob {
  kind: SyncKind;
  /** Quem pediu, só para o log. */
  trigger: 'boot' | 'schedule';
  /** O instante (ISO, UTC) em que a ocorrência agendada venceu. */
  dueAt?: string;
}

/** O que o despachante do Ledger enfileira para cada assinante (`ledger/dispatcher.ts`). */
export interface EventJob {
  eventId: string;
  seq: number;
  type: string;
  subscriber: string;
}

export interface CatalogWorkersOptions {
  jobs: JobQueue;
  /** Pool do `scheduler_rw`: lê o kill switch e os eventos. */
  db: Pool;
  sync: CatalogSync;
  logger?: Logger;
  /** De quanto em quanto tempo olhar as filas quando estão vazias, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
}

interface StoredEvent {
  id: string;
  type: string;
  payload: unknown;
  correlation_id: string;
}

async function loadEvent(db: Pool, id: string): Promise<StoredEvent> {
  const { rows } = await db.query<StoredEvent>(
    'SELECT id, type, payload, correlation_id FROM events WHERE id = $1',
    [id],
  );
  const event = rows[0];
  // O despachante só enfileira eventos que existem: se sumiu, algo está muito errado (e o job tenta de novo).
  if (!event) throw new InvariantError(`o evento ${id} do job não existe no Ledger`);
  return event;
}

export async function registerCatalogWorkers(options: CatalogWorkersOptions): Promise<void> {
  const { jobs, db, sync } = options;
  const logger = options.logger ?? noopLogger;
  const polling =
    options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds };

  await defineWorker<SyncJob>({
    name: 'catalog-sync',
    queue: CATALOG_QUEUES.sync,
    jobs,
    db,
    logger,
    concurrency: 1,
    ...polling,
    handler: async (job) => {
      try {
        await sync.run(job.data.kind, {});
      } catch (error) {
        // Outra sincronização completa já está rodando: ela basta (relê o catálogo inteiro). Não é falha.
        if (error instanceof SyncBusyError) {
          logger.info(
            { kind: job.data.kind },
            'sincronização ignorada: já existe uma em andamento',
          );
          return;
        }
        throw error;
      }
    },
  });

  await defineWorker<EventJob>({
    name: 'catalog-product-sync',
    queue: CATALOG_QUEUES.product,
    jobs,
    db,
    logger,
    ...polling,
    handler: async (job) => {
      const event = await loadEvent(db, job.data.eventId);
      const payload =
        event.type === 'shopify.product.created'
          ? parsePayload('shopify.product.created', event.payload)
          : parsePayload('shopify.product.updated', event.payload);
      await sync.syncProduct(payload.gid, {
        correlationId: event.correlation_id,
        causationId: event.id,
      });
    },
  });

  await defineWorker<EventJob>({
    name: 'catalog-inventory-sync',
    queue: CATALOG_QUEUES.inventory,
    jobs,
    db,
    logger,
    ...polling,
    handler: async (job) => {
      const event = await loadEvent(db, job.data.eventId);
      const payload = parsePayload('shopify.inventory.updated', event.payload);
      await sync.syncInventoryItem(payload.inventoryItemGid, {
        correlationId: event.correlation_id,
        causationId: event.id,
      });
    },
  });
}
