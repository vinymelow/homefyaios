'use client';

import type { CreativesOptionsResponse, VideoProviderId } from '@homefy/contracts';
import { CheckCircle2, Clapperboard, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { PROVIDER_LABEL, roundEstimate } from '@/lib/creatives';
import { formatCents, formatMicroUsd } from '@/lib/format';
import { missingVideoCaps, useLimits } from '@/lib/limits';
import { selectIsStale, useJarvisStore } from '@/lib/store';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/states';
import { useCreativesOptions, useRequestCreatives } from './queries';

/**
 * "Pedir criativos" (§13.5): o diálogo diz a verdade ANTES do pedido. O que a rodada faz, quanto ela pode custar no pior caso, quais
 * provedores têm a licença comercial confirmada (P3; sem ela nada é gerado, então a opção nem se escolhe) e se os três tetos estão
 * definidos (P8). Pedir é um PEDIDO: o Alfred confere tudo de novo, e o dono lê o motivo em português se algo impedir. Dois
 * provedores são o bake-off: os mesmos roteiros nos dois.
 */
export function RequestCreativesDialog({
  productId,
  title,
  onClose,
}: {
  productId: string;
  title: string | null;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const options = useCreativesOptions();
  const limits = useLimits();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      data-testid="request-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[92dvh] w-[min(94vw,40rem)] overflow-y-auto rounded-(--radius-card) border border-border bg-surface shadow-card p-5 text-text backdrop:bg-black/60"
    >
      <h2 id={titleId} className="text-lg font-semibold">
        Pedir criativos
      </h2>
      <p data-testid="request-product" className="mb-4 text-sm text-dim">
        {title ?? 'Produto'}
      </p>
      {options.isPending || limits.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : options.isError || limits.isError ? (
        <p role="alert" className="text-sm text-attention">
          {errorMessage(options.error ?? limits.error)}
        </p>
      ) : (
        <Form
          productId={productId}
          options={options.data}
          missingCaps={missingVideoCaps(limits.data.items).map((cap) => cap.title.toLowerCase())}
          onDone={() => dialog.current?.close()}
        />
      )}
    </dialog>
  );
}

function Form({
  productId,
  options,
  missingCaps,
  onDone,
}: {
  productId: string;
  options: CreativesOptionsResponse;
  missingCaps: string[];
  onDone: () => void;
}) {
  const stale = useJarvisStore(selectIsStale);
  const request = useRequestCreatives(productId);
  const noteId = useId();
  const licensed = options.providers.filter((provider) => provider.commercialUseOk);
  const [selected, setSelected] = useState<VideoProviderId[]>(() =>
    licensed.some((provider) => provider.id === options.defaultProvider)
      ? [options.defaultProvider]
      : [],
  );
  const [note, setNote] = useState('');

  const estimate = roundEstimate(options, selected);
  const videos = estimate.videosPerProvider * selected.length;
  const blocked = missingCaps.length > 0;

  if (request.isSuccess) {
    return (
      <div role="status" data-testid="request-done" className="flex flex-col gap-3">
        <p className="flex items-center gap-2 text-sm">
          <CheckCircle2 aria-hidden className="size-4 text-ok" />
          Rodada pedida. O Diretor de Criação escreve os roteiros agora, o Auditor os confere antes
          de qualquer gasto, e os vídeos aparecem na matriz conforme ficam prontos.
        </p>
        <Button variant="primary" onClick={onDone}>
          Fechar
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (selected.length > 0 && !blocked && !stale)
          request.mutate({ providers: selected, note });
      }}
    >
      {options.simulated ? (
        <p
          role="note"
          data-testid="request-simulated"
          className="rounded-(--radius-control) border border-border bg-surface-2 px-3 py-2 text-sm"
        >
          Modo de testes: os vídeos saem do provedor falso, são simulados e nada é cobrado.
        </p>
      ) : null}

      <p className="text-sm text-dim">
        O Diretor de Criação escreve {options.concepts} conceitos com {options.hooksPerConcept}{' '}
        ganchos cada ({options.concepts * options.hooksPerConcept} vídeos por provedor). O Auditor
        lê os roteiros antes de gastar, cada vídeo passa pelas checagens e pelo Auditor, e você
        revisa uma amostra. Com {options.minApprovedForTest} aprovados o produto está pronto para o
        teste de anúncios.
      </p>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Provedor de vídeo</legend>
        {options.providers.map((provider) => {
          const checked = selected.includes(provider.id);
          const seconds = provider.allowedSeconds.join(' ou ');
          return (
            <label
              key={provider.id}
              data-testid={`provider-${provider.id}`}
              className={`flex items-start gap-3 rounded-(--radius-control) border p-3 text-sm ${
                provider.commercialUseOk ? 'cursor-pointer' : 'opacity-70'
              } ${checked ? 'border-text bg-surface-2' : 'border-border'}`}
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4"
                checked={checked}
                disabled={!provider.commercialUseOk || request.isPending}
                onChange={() =>
                  setSelected((now) => {
                    if (now.includes(provider.id)) return now.filter((id) => id !== provider.id);
                    // Dois provedores já são o bake-off; um terceiro não existe.
                    return now.length >= 2 ? now : [...now, provider.id];
                  })
                }
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">
                  {PROVIDER_LABEL[provider.id]}
                  {provider.id === options.defaultProvider ? (
                    <span className="font-normal text-dim"> (o padrão)</span>
                  ) : null}
                </span>
                <span className="text-dim">
                  <span className="num">{formatMicroUsd(provider.pricePerSecondUsdMicros)}</span>{' '}
                  por segundo · vídeos de {seconds} s
                </span>
                {provider.commercialUseOk ? null : (
                  <span data-testid={`provider-${provider.id}-blocked`} className="text-working">
                    A licença de uso comercial ainda não foi confirmada por você (pendência P3):
                    nada será gerado com este provedor.
                  </span>
                )}
                {provider.verified || provider.id === 'fake' ? null : (
                  <span className="text-dim">
                    Preço e duração vêm da documentação pública e ainda não foram conferidos numa
                    chamada de verdade.
                  </span>
                )}
              </span>
            </label>
          );
        })}
        {selected.length === 2 ? (
          <p className="text-xs text-dim">
            Dois provedores são uma comparação (bake-off): os mesmos roteiros nos dois.
          </p>
        ) : null}
      </fieldset>

      {selected.length > 0 ? (
        <p data-testid="request-estimate" className="text-sm">
          No pior caso, até <span className="num font-medium">{videos}</span> vídeos custam de{' '}
          <span className="num font-medium">{formatCents(estimate.minCents)}</span> a{' '}
          <span className="num font-medium">{formatCents(estimate.maxCents)}</span>. Cada vídeo só é
          pedido se couber nos seus três tetos.
        </p>
      ) : null}

      {blocked ? (
        <p
          role="alert"
          data-testid="request-caps-missing"
          className="flex items-start gap-2 text-sm"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-working" />
          <span>
            Defina primeiro {missingCaps.join(', ')} em{' '}
            <Link href="/creatives#tetos" className="underline" onClick={onDone}>
              Tetos de IA e vídeo
            </Link>
            . Sem os três, nenhum vídeo é gerado.
          </span>
        </p>
      ) : null}

      <div className="flex flex-col gap-1">
        <label htmlFor={noteId} className="text-sm text-dim">
          Uma nota para o Diretor de Criação (opcional, até 500 caracteres)
        </label>
        <textarea
          id={noteId}
          value={note}
          maxLength={500}
          rows={2}
          onChange={(event) => setNote(event.target.value)}
          className="rounded-(--radius-control) border border-border bg-bg px-3 py-2 text-sm"
        />
      </div>

      {request.isError ? (
        <p role="alert" data-testid="request-error" className="text-sm text-attention">
          {errorMessage(request.error)}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          data-testid="request-submit"
          disabled={selected.length === 0 || blocked || stale || request.isPending}
        >
          <Clapperboard aria-hidden className="size-4" />
          {request.isPending ? 'Pedindo…' : 'Pedir rodada'}
        </Button>
        <Button onClick={onDone} disabled={request.isPending}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
