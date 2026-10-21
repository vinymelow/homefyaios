'use client';

import type { LimitView } from '@homefy/contracts';
import { CheckCircle2, Fingerprint, TriangleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  formatCap,
  missingSiteCaps,
  missingVideoCaps,
  parseDollars,
  SITE_CAPS,
  useLimits,
  useSetLimit,
  VIDEO_CAPS,
  type Cap,
} from '@/lib/limits';
import { Button } from '../ui/button';
import { ErrorState, Skeleton } from '../ui/states';

/**
 * O painel dos três tetos de IA e vídeo (§13.5; ADR-041 ponto 13; G-115). Definir os três é o ato de AUTORIZAR o gasto com vídeo:
 * sem qualquer um deles nenhum vídeo é gerado (INV-011). Nenhum valor vem pronto; o número do pacote de planejamento aparece só como
 * "referência a confirmar" e não vale até o dono definir o dele. Definir limita um gasto, então pede a passkey recente.
 */
export function CapsPanel() {
  const limits = useLimits();
  return (
    <section
      id="tetos"
      aria-labelledby="tetos-titulo"
      data-testid="caps-panel"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-border bg-surface shadow-card p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="tetos-titulo" className="text-base font-medium">
          Tetos de IA e vídeo
        </h2>
        <p className="text-sm text-dim">
          Definir os três é o que autoriza o gasto com vídeo. Sem eles o Alfred não gera nenhum
          vídeo, e cada vídeo só é pedido se couber nos três ao mesmo tempo.
        </p>
      </div>
      {limits.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : limits.isError ? (
        <ErrorState error={limits.error} onRetry={() => void limits.refetch()} />
      ) : (
        <>
          <Verdict items={limits.data.items} />
          <div className="grid gap-4 md:grid-cols-3">
            {VIDEO_CAPS.map((cap) => (
              <CapForm
                key={cap.key}
                cap={cap}
                item={limits.data.items.find((item) => item.key === cap.key)}
              />
            ))}
          </div>
          <SiteCaps items={limits.data.items} />
        </>
      )}
    </section>
  );
}

/**
 * Os tetos das imagens da página (M5b): só apertam os três de cima, e sem eles nenhuma imagem é gerada (a página segue só com as fotos do
 * produto). Mesmo molde dos de vídeo, na mesma tela, porque o dono os define juntos.
 */
function SiteCaps({ items }: { items: readonly LimitView[] }) {
  const missing = missingSiteCaps(items);
  return (
    <div data-testid="site-caps" className="flex flex-col gap-3 border-t border-border pt-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Tetos das imagens da página</h3>
        <p className="text-sm text-dim">
          Valem à parte dos tetos de anúncio e só apertam os três de cima. Sem os três definidos o
          Alfred não gera nenhuma imagem da página: ela segue só com as fotos do produto.
        </p>
      </div>
      {missing.length === 0 ? (
        <p role="status" data-testid="site-caps-ok" className="flex items-center gap-2 text-sm">
          <CheckCircle2 aria-hidden className="size-4 text-ok" />
          Os três tetos das imagens estão definidos.
        </p>
      ) : (
        <p role="status" data-testid="site-caps-missing" className="flex items-start gap-2 text-sm">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-working" />
          <span>
            Falta definir: {missing.map((cap) => cap.title.toLowerCase()).join(', ')}. Enquanto
            faltar algum, nenhuma imagem é gerada.
          </span>
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        {SITE_CAPS.map((cap) => (
          <CapForm key={cap.key} cap={cap} item={items.find((item) => item.key === cap.key)} />
        ))}
      </div>
    </div>
  );
}

function Verdict({ items }: { items: readonly LimitView[] }) {
  const missing = missingVideoCaps(items);
  return missing.length === 0 ? (
    <p role="status" data-testid="caps-ok" className="flex items-center gap-2 text-sm">
      <CheckCircle2 aria-hidden className="size-4 text-ok" />
      Os três tetos estão definidos: o Alfred pode pedir vídeos, sempre dentro deles.
    </p>
  ) : (
    <p role="status" data-testid="caps-missing" className="flex items-start gap-2 text-sm">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-working" />
      <span>
        Falta definir: {missing.map((cap) => cap.title.toLowerCase()).join(', ')}. Enquanto faltar
        algum, nenhum vídeo é gerado.
      </span>
    </p>
  );
}

function CapForm({ cap, item }: { cap: Cap; item: LimitView | undefined }) {
  const inputId = useId();
  const [raw, setRaw] = useState('');
  const set = useSetLimit();
  const value = parseDollars(raw, cap.unitsPerDollar);
  const outOfRange = value !== null && item !== undefined && (value < item.min || value > item.max);
  const invalid = raw.trim() !== '' && (value === null || outOfRange);
  const current = item?.value ?? null;
  const reference = item?.reference ?? null;

  return (
    <form
      data-testid={`cap-${cap.key}`}
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (value !== null && !outOfRange) {
          set.mutate({ key: cap.key, value }, { onSuccess: () => setRaw('') });
        }
      }}
    >
      <label htmlFor={inputId} className="text-sm font-medium">
        {cap.title}
      </label>
      <p data-testid={`cap-current-${cap.key}`} className="text-sm">
        {current === null ? (
          <span className="text-working">não definido</span>
        ) : (
          <>
            hoje: <span className="num font-medium">{formatCap(cap, current)}</span>
          </>
        )}
      </p>
      <div className="flex gap-2">
        <div className="relative">
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-dim"
          >
            US$
          </span>
          <input
            id={inputId}
            data-testid={`cap-input-${cap.key}`}
            inputMode="decimal"
            autoComplete="off"
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
            aria-invalid={invalid}
            aria-describedby={`${inputId}-help`}
            placeholder="ex.: 10,00"
            className="num h-10 w-32 rounded-(--radius-control) border border-border bg-bg pr-3 pl-11 text-sm"
          />
        </div>
        <Button
          type="submit"
          variant="primary"
          data-testid={`cap-save-${cap.key}`}
          disabled={value === null || outOfRange || set.isPending}
        >
          <Fingerprint aria-hidden className="size-4" />
          {set.isPending ? 'Confirmando…' : 'Definir'}
        </Button>
      </div>
      <p id={`${inputId}-help`} className={invalid ? 'text-xs text-attention' : 'text-xs text-dim'}>
        {invalid ? 'Informe um valor em dólares, como 6 ou 6,50.' : cap.help}
        {reference !== null && !invalid ? (
          <>
            {' '}
            <span data-testid={`cap-reference-${cap.key}`}>
              Referência do pacote: {formatCap(cap, reference)}, a confirmar (não vale até você
              definir).
            </span>
          </>
        ) : null}
      </p>
      {set.isError ? (
        <p role="alert" data-testid={`cap-error-${cap.key}`} className="text-sm text-attention">
          {errorMessage(set.error)}
        </p>
      ) : null}
      {set.isSuccess ? (
        <p role="status" data-testid={`cap-saved-${cap.key}`} className="text-sm text-ok">
          Definido: {formatCap(cap, set.data.value)}.
        </p>
      ) : null}
    </form>
  );
}
