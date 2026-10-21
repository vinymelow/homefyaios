import type { DiscoveryEvidence } from '@homefy/contracts';
import type { ReactNode } from 'react';
import {
  CREATIVE_KIND_LABEL,
  daysRunningLabel,
  reviewsLabel,
  triggerLabel,
  yesNo,
} from '@/lib/discovery';
import { formatCents } from '@/lib/format';
import { pillClass } from '../ui/badges';
import { SafeLink } from './SafeLink';

const NOT_OBSERVED = 'não observado';

/** Uma linha "rótulo: valor" do dossiê. O valor é SEMPRE texto (INV-004): nada aqui vira HTML. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
      <dt className="text-dim">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  );
}

const orNotObserved = (value: string | null): string =>
  value === null || value.trim() === '' ? NOT_OBSERVED : value;

/**
 * O dossiê do candidato: POR QUE ele parece um winner. Anúncio, oferta, página, o que não deu para confirmar e as fontes. Tudo é
 * dado não confiável já saneado pela origem; a tela o mostra como texto, e só endereços http(s) viram link.
 */
export function Dossier({
  evidence,
  sourceUrls,
}: {
  evidence: DiscoveryEvidence;
  sourceUrls: readonly string[];
}) {
  const { ad, offer, page, limitations } = evidence;
  return (
    <div
      data-testid="dossier"
      className="flex flex-col gap-4 border-t border-border px-4 py-3 text-sm"
    >
      <Block title="Anúncio">
        <dl className="flex flex-col gap-1.5">
          <Field label="Plataforma">{ad.platform}</Field>
          <Field label="Perfil">{orNotObserved(ad.profile)}</Field>
          <Field label="Formato do criativo">{CREATIVE_KIND_LABEL[ad.creativeKind]}</Field>
          <Field label="O que mostra">{orNotObserved(ad.summary)}</Field>
          <Field label="Roda há">
            {ad.daysRunning === null ? NOT_OBSERVED : daysRunningLabel(ad.daysRunning)}
          </Field>
          <Field label="Link de destino">
            {ad.landingUrl === null ? NOT_OBSERVED : <SafeLink url={ad.landingUrl} />}
          </Field>
        </dl>
      </Block>

      <Block title="Oferta">
        <dl className="flex flex-col gap-1.5">
          <Field label="Oferta">{orNotObserved(offer.text)}</Field>
          <Field label="Preço">
            {offer.priceCents === null ? (
              NOT_OBSERVED
            ) : (
              <span className="num">{formatCents(offer.priceCents)}</span>
            )}
          </Field>
        </dl>
      </Block>

      <Block title="Página">
        <dl className="flex flex-col gap-1.5">
          <Field label="Tem vídeo">{yesNo(page.hasVideo)}</Field>
          <Field label="Imagens">
            <span className="num">{page.imageCount}</span>
          </Field>
          <Field label="Seções">
            {page.structure.length === 0 ? NOT_OBSERVED : page.structure.join(' › ')}
          </Field>
          <Field label="Gatilhos de conversão">
            {page.triggers.length === 0 ? (
              'nenhum visto'
            ) : (
              <ul className="flex flex-wrap gap-1.5" data-testid="dossier-triggers">
                {page.triggers.map((key) => (
                  <li key={key} className={pillClass('info')}>
                    {triggerLabel(key)}
                  </li>
                ))}
              </ul>
            )}
          </Field>
          <Field label="Reviews">{reviewsLabel(page.hasReviews, page.reviewCount)}</Field>
          <Field label="Upsell">{yesNo(page.hasUpsell)}</Field>
          <Field label="Cross-sell">{yesNo(page.hasCrossSell)}</Field>
          <Field label="Trecho da copy">
            {page.copySnapshot.trim() === '' ? (
              NOT_OBSERVED
            ) : (
              <span data-testid="dossier-copy" className="whitespace-pre-line text-dim">
                {page.copySnapshot}
              </span>
            )}
          </Field>
        </dl>
      </Block>

      <Block title="O que não deu para confirmar">
        {limitations.length === 0 ? (
          <p className="text-dim">Nada a declarar.</p>
        ) : (
          <ul data-testid="dossier-limitations" className="list-disc pl-5">
            {limitations.map((item, index) => (
              <li key={`${index}-${item}`} className="break-words">
                {item}
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Fontes">
        <ul data-testid="dossier-sources" className="flex flex-col gap-1">
          {sourceUrls.map((url, index) => (
            <li key={`${index}-${url}`}>
              <SafeLink url={url} />
            </li>
          ))}
        </ul>
      </Block>

      <p role="note" className="text-xs text-dim">
        Anúncio rodando há muito tempo é um sinal, não prova de lucro.
      </p>
    </div>
  );
}
