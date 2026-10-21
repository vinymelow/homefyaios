import type { ApprovalCard } from '@homefy/contracts';
import { useId } from 'react';
import { AD_FORMAT_LABEL, competitorLink, daysRunningText } from '@/lib/decisions';
import { labelOf } from '@/lib/lookup';
import { Button } from '../ui/button';

type CompetitorSummaryData = Extract<ApprovalCard['summary'], { kind: 'competitor_set' }>;
type Competitor = NonNullable<CompetitorSummaryData['competitors']>[number];

/**
 * Os dados do concorrente, um por linha de texto. Tudo vem de fora (nome, plataforma, oferta, endereço): entra como TEXTO, nunca
 * como marcação nem como instrução (INV-004). O endereço só vira link se for http(s) (ver `competitorLink`).
 */
function Details({ competitor, id }: { competitor: Competitor; id?: string }) {
  const link = competitorLink(competitor.url);
  return (
    <div id={id} className="flex flex-col gap-0.5 text-sm text-dim">
      <span className="break-words">
        {competitor.platform}
        {competitor.daysRunning !== null ? ` · ${daysRunningText(competitor.daysRunning)}` : ''}
        {` · ${labelOf(AD_FORMAT_LABEL, competitor.adFormat)}`}
      </span>
      {competitor.offer ? (
        <span data-testid="competitor-offer" className="break-words">
          Oferta: {competitor.offer}
        </span>
      ) : null}
      {link ? (
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="competitor-link"
          className="w-fit break-all text-text underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          {link.host}
        </a>
      ) : (
        <span data-testid="competitor-url-text" className="break-all">
          {competitor.url}
        </span>
      )}
    </div>
  );
}

/**
 * O cartão de concorrentes (D-20, T-524): quem o A2 ENCONTROU para o produto, ainda sem ler nenhuma página. O dono marca os que
 * valem a leitura; o número de cada item (a ordem do cartão) é o que vai na resposta. Aberto, é uma lista de caixas de marcar
 * (`checked` e `onChange`, controlados por quem responde); depois de decidido, é só a lista, sem caixas. A escolha mora em
 * `DecisionCardView`, porque Aprovar manda os números marcados.
 */
export function CompetitorSummary({
  summary,
  checked,
  onChange,
}: {
  summary: CompetitorSummaryData;
  /** Os números (de 1) marcados; sem `onChange` a lista é só leitura. */
  checked?: readonly number[];
  onChange?: (checked: number[]) => void;
}) {
  const baseId = useId();
  const { competitors } = summary;

  if (competitors === null) {
    return (
      <p role="alert" data-testid="competitors-unreadable" className="text-sm text-attention">
        A lista não pôde ser lida. Você pode rejeitar ou adiar.
      </p>
    );
  }

  const all = competitors.map((_, index) => index + 1);
  const marked = new Set(checked ?? all);
  const toggle = (number: number) =>
    onChange?.(all.filter((n) => (n === number ? !marked.has(n) : marked.has(n))));

  if (!onChange) {
    return (
      <ol
        aria-label="Concorrentes listados"
        data-testid="competitors-list"
        className="flex flex-col gap-3"
      >
        {competitors.map((competitor, index) => (
          <li key={index} data-testid="competitor" className="flex flex-col gap-0.5">
            <span className="text-sm font-medium break-words">
              <span className="num text-dim">{index + 1}.</span> {competitor.name}
            </span>
            <Details competitor={competitor} />
          </li>
        ))}
      </ol>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="competitors-summary">
      <p data-testid="competitors-note" className="text-sm">
        Nenhuma página foi lida ainda. Só leio as que você marcar.
      </p>
      <fieldset className="flex flex-col gap-3" data-testid="competitors-checklist">
        <legend className="mb-1 text-sm font-medium">Concorrentes encontrados</legend>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" data-testid="competitors-all" onClick={() => onChange(all)}>
            Marcar todos
          </Button>
          <Button size="sm" data-testid="competitors-none" onClick={() => onChange([])}>
            Desmarcar todos
          </Button>
          <span role="status" data-testid="competitors-count" className="num text-sm text-dim">
            {marked.size} de {competitors.length} marcados
          </span>
        </div>
        <ol className="flex flex-col gap-2">
          {competitors.map((competitor, index) => {
            const number = index + 1;
            const inputId = `${baseId}-c${number}`;
            const isChecked = marked.has(number);
            return (
              <li
                key={number}
                data-testid="competitor"
                className={`flex items-start gap-3 rounded-(--radius-control) border p-3 ${
                  isChecked ? 'border-text bg-surface-2' : 'border-border'
                }`}
              >
                <input
                  id={inputId}
                  type="checkbox"
                  data-testid={`competitor-check-${number}`}
                  className="mt-0.5 size-4 shrink-0"
                  checked={isChecked}
                  aria-describedby={`${inputId}-d`}
                  onChange={() => toggle(number)}
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <label
                    htmlFor={inputId}
                    className="cursor-pointer text-sm font-medium break-words pointer-coarse:py-2.5"
                  >
                    <span className="num text-dim">{number}.</span> {competitor.name}
                  </label>
                  <Details competitor={competitor} id={`${inputId}-d`} />
                </div>
              </li>
            );
          })}
        </ol>
      </fieldset>
    </div>
  );
}
