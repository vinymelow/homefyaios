'use client';

import type { ProductDetail } from '@homefy/contracts';
import { actorLabel, describeEvent } from '@/lib/describe-event';
import { formatDateTime } from '@/lib/format';

/** A linha do tempo do produto na Visão geral: cada evento do Ledger em português (§13.2). Carregada à parte (o catálogo de eventos é grande). */
export function ProductTimeline({ timeline }: { timeline: ProductDetail['timeline'] }) {
  return (
    <section aria-labelledby="linha-do-tempo" className="flex flex-col gap-2">
      <h2 id="linha-do-tempo" className="text-base font-medium">
        Linha do tempo
      </h2>
      {timeline.length === 0 ? (
        <p className="text-sm text-dim">Nada registrado no Ledger sobre este produto ainda.</p>
      ) : (
        <ol data-testid="detail-timeline" className="flex flex-col gap-1.5">
          {timeline.map((event) => (
            <li key={event.seq} className="flex flex-wrap gap-x-3 text-sm">
              <time dateTime={event.ts} className="num text-dim">
                {formatDateTime(event.ts)}
              </time>
              <span>{describeEvent(event).text}</span>
              <span className="text-dim">{actorLabel(event.actor)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
