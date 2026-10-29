import type { ApprovalCard } from '@homefy/contracts';
import { useId } from 'react';
import { assetUrl, ASSET_KIND_LABEL, PROVENANCE_LABEL } from '@/lib/library';
import { competitorLink } from '@/lib/decisions';
import { Button } from '../ui/button';

type AssetSummaryData = Pick<Extract<ApprovalCard['summary'], { kind: 'asset_set' }>, 'assets'>;
type Asset = NonNullable<AssetSummaryData['assets']>[number];

const usd = (micros: number): string => `US$ ${(micros / 1_000_000).toFixed(2).replace('.', ',')}`;

/**
 * Os dados do ativo, um por linha de texto. O propósito, o texto alternativo e o endereço da foto real vêm de agente e de fora: entram como TEXTO,
 * nunca como marcação nem como instrução (INV-004). O endereço só vira link se for http(s).
 */
function Details({ asset, id }: { asset: Asset; id?: string }) {
  const reference = competitorLink(asset.referenceUrl);
  return (
    <div id={id} className="flex flex-col gap-0.5 text-sm text-dim">
      <span data-testid="asset-purpose" className="break-words">
        {asset.purpose}
      </span>
      <span className="num break-words">
        {ASSET_KIND_LABEL[asset.kind]} · {asset.width}×{asset.height} ·{' '}
        <span data-testid="asset-provenance">{PROVENANCE_LABEL[asset.provenance]}</span>
        {asset.costUsdMicros === null ? '' : ` · custou ${usd(asset.costUsdMicros)}`}
      </span>
      <span data-testid="asset-alt" className="break-words">
        Texto alternativo: {asset.alt}
      </span>
      {reference ? (
        <a
          href={reference.href}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="asset-reference-link"
          className="w-fit break-all text-text underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          Foto real de onde partiu ({reference.host})
        </a>
      ) : (
        <span data-testid="asset-reference-text" className="break-all">
          Foto real: {asset.referenceUrl}
        </span>
      )}
    </div>
  );
}

/**
 * O cartão dos ativos da página (M5b, T-536; ADR-046 ponto 6): as imagens que o X5 gerou, cada uma com a miniatura (o proxy dos ativos da Alfred,
 * a mesma origem) e a foto real de onde partiu. O dono marca as que entram na página; o número de cada item (a ordem do cartão) é o que vai na
 * resposta. Aberto, é uma lista de caixas de marcar (`checked` e `onChange`, controlados por quem responde); decidido, é só a lista.
 */
export function AssetSummary({
  summary,
  checked,
  onChange,
}: {
  summary: AssetSummaryData;
  /** Os números (de 1) marcados; sem `onChange` a lista é só leitura. */
  checked?: readonly number[];
  onChange?: (checked: number[]) => void;
}) {
  const baseId = useId();
  const { assets } = summary;

  if (assets === null) {
    return (
      <p role="alert" data-testid="assets-unreadable" className="text-sm text-attention">
        As imagens não puderam ser lidas. Você pode rejeitar ou adiar.
      </p>
    );
  }

  const all = assets.map((_, index) => index + 1);
  const marked = new Set(checked ?? all);
  const toggle = (number: number) =>
    onChange?.(all.filter((n) => (n === number ? !marked.has(n) : marked.has(n))));

  const Thumb = ({ asset }: { asset: Asset }) => (
    <img
      data-testid="asset-thumb"
      src={assetUrl(asset.id)}
      alt={asset.alt}
      width={asset.width}
      height={asset.height}
      loading="lazy"
      className="max-h-40 w-full max-w-xs rounded-(--radius-control) border border-border bg-surface-2 object-contain"
    />
  );

  if (!onChange) {
    return (
      <ol aria-label="Imagens da página" data-testid="assets-list" className="flex flex-col gap-3">
        {assets.map((asset, index) => (
          <li key={asset.id} data-testid="asset" className="flex flex-col gap-1">
            <span className="text-sm font-medium break-words">
              <span className="num text-dim">{index + 1}.</span> {asset.slot}
            </span>
            <Thumb asset={asset} />
            <Details asset={asset} />
          </li>
        ))}
      </ol>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="assets-summary">
      <p data-testid="assets-note" className="text-sm">
        Imagens geradas por IA a partir de fotos reais do produto. Só entram na página as que você
        marcar.
      </p>
      <fieldset className="flex flex-col gap-3" data-testid="assets-checklist">
        <legend className="mb-1 text-sm font-medium">Imagens geradas</legend>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" data-testid="assets-all" onClick={() => onChange(all)}>
            Marcar todas
          </Button>
          <Button size="sm" data-testid="assets-none" onClick={() => onChange([])}>
            Desmarcar todas
          </Button>
          <span role="status" data-testid="assets-count" className="num text-sm text-dim">
            {marked.size} de {assets.length} marcadas
          </span>
        </div>
        <ol className="flex flex-col gap-2">
          {assets.map((asset, index) => {
            const number = index + 1;
            const inputId = `${baseId}-a${number}`;
            const isChecked = marked.has(number);
            return (
              <li
                key={asset.id}
                data-testid="asset"
                className={`flex items-start gap-3 rounded-(--radius-control) border p-3 ${
                  isChecked ? 'border-text bg-surface-2' : 'border-border'
                }`}
              >
                <input
                  id={inputId}
                  type="checkbox"
                  data-testid={`asset-check-${number}`}
                  className="mt-0.5 size-4 shrink-0"
                  checked={isChecked}
                  aria-describedby={`${inputId}-d`}
                  onChange={() => toggle(number)}
                />
                <div className="flex min-w-0 flex-col gap-1">
                  <label
                    htmlFor={inputId}
                    className="cursor-pointer text-sm font-medium break-words pointer-coarse:py-2.5"
                  >
                    <span className="num text-dim">{number}.</span> {asset.slot}
                  </label>
                  <Thumb asset={asset} />
                  <Details asset={asset} id={`${inputId}-d`} />
                </div>
              </li>
            );
          })}
        </ol>
      </fieldset>
    </div>
  );
}
