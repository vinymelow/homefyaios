'use client';

import { CheckCircle2, Telescope } from 'lucide-react';
import { useId, useState } from 'react';
import { BATCH_REQUEST_DONE, batchRequestError } from '@/lib/discovery';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { useRequestBatch } from './queries';

/** O limite do termo (o do contrato `DiscoveryBatchRequest`). */
const QUERY_MAX = 200;

/**
 * "Pedir um lote agora": abre um lote fora do domingo, com um termo opcional para focar a busca. É um PEDIDO: a Alfred o enfileira e
 * pode recusar (já tem um na fila; a descoberta não está ligada). Cada recusa diz o motivo em português.
 */
export function BatchRequest() {
  const request = useRequestBatch();
  const stale = useJarvisStore(selectIsStale);
  const [query, setQuery] = useState('');
  const fieldId = useId();

  return (
    <form
      data-testid="batch-request"
      className="flex flex-col gap-2 rounded-(--radius-card) border border-border bg-surface p-4 shadow-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (request.isPending || stale) return;
        request.mutate({ query }, { onSuccess: () => setQuery('') });
      }}
    >
      <label htmlFor={fieldId} className="text-sm text-dim">
        Termo de busca (opcional)
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={fieldId}
          type="text"
          value={query}
          maxLength={QUERY_MAX}
          placeholder="ex.: organizador de cozinha"
          onChange={(event) => {
            setQuery(event.target.value);
            if (!request.isPending) request.reset();
          }}
          className="h-10 min-w-0 flex-1 basis-56 rounded-(--radius-control) border border-border bg-bg px-3 text-sm"
        />
        <Button
          type="submit"
          variant="primary"
          data-testid="batch-request-submit"
          disabled={request.isPending || stale}
        >
          <Telescope aria-hidden className="size-4" />
          {request.isPending ? 'Pedindo…' : 'Pedir um lote agora'}
        </Button>
      </div>
      {request.isSuccess ? (
        <p
          role="status"
          data-testid="batch-request-done"
          className="flex items-center gap-2 text-sm"
        >
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-ok" />
          {BATCH_REQUEST_DONE}
        </p>
      ) : null}
      {request.isError ? (
        <p role="alert" data-testid="batch-request-error" className="text-sm text-attention">
          {batchRequestError(request.error)}
        </p>
      ) : null}
    </form>
  );
}
