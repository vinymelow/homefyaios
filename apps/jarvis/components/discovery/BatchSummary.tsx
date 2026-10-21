import type { DiscoveryBatch, DiscoveryBatchStatus } from '@homefy/contracts';
import { BATCH_STATUS_LABEL, TRIGGER_LABEL, batchCountsLine } from '@/lib/discovery';
import { formatDateTime } from '@/lib/format';
import { pillClass, type Tone } from '../ui/badges';

const BATCH_TONE: Record<DiscoveryBatchStatus, Tone> = {
  open: 'info',
  closed: 'neutral',
  failed: 'danger',
};

/** O resumo do lote: o estado, a data, quantos foram recomendados e, em destaque, por que o lote veio menor. */
export function BatchSummary({ batch }: { batch: DiscoveryBatch }) {
  return (
    <section
      aria-label="Lote mais recente"
      data-testid="batch-summary"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="batch-status"
          data-status={batch.status}
          className={pillClass(BATCH_TONE[batch.status])}
        >
          {BATCH_STATUS_LABEL[batch.status]}
        </span>
        <span className="num text-sm text-dim">
          {formatDateTime(batch.openedAt)} · {TRIGGER_LABEL[batch.trigger]}
        </span>
      </div>
      <p data-testid="batch-counts" className="num text-base font-medium">
        {batchCountsLine(batch)}
      </p>
      {batch.shortReason ? (
        <p
          role="note"
          data-testid="batch-short-reason"
          className="rounded-(--radius-control) border border-transparent bg-working-bg px-3 py-2 text-sm font-semibold text-working"
        >
          Lote menor: {batch.shortReason}
        </p>
      ) : null}
    </section>
  );
}
