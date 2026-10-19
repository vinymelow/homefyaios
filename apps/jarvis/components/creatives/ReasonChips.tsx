'use client';

import type { ReviewReason } from '@homefy/contracts';
import { REVIEW_REASON_LABEL, REVIEW_REASON_ORDER } from '@/lib/creatives';

/**
 * Os motivos rápidos da rejeição (§13.5): produto errado, texto ilegível, promessa proibida, aparência artificial, outro. Alimentam
 * a avaliação do A6 e a taxa de rejeição que decide quanto o dono revisa. Caixas de marcar de verdade (leitor de tela e teclado),
 * com o número da tecla do modo revisão ao lado de cada uma.
 */
export function ReasonChips({
  selected,
  onToggle,
  disabled = false,
}: {
  selected: readonly ReviewReason[];
  onToggle: (reason: ReviewReason) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="flex flex-wrap gap-2" disabled={disabled}>
      <legend className="mb-1.5 text-sm text-dim">Por que rejeitar? (escolha um ou mais)</legend>
      {REVIEW_REASON_ORDER.map((reason, index) => {
        const checked = selected.includes(reason);
        return (
          <label
            key={reason}
            data-testid={`reason-${reason}`}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-(--radius-control) border px-3 py-2 text-sm pointer-coarse:min-h-11 ${
              checked ? 'border-text bg-surface-2 font-medium' : 'border-border bg-surface'
            }`}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onToggle(reason)}
              className="size-4 accent-current"
            />
            {REVIEW_REASON_LABEL[reason]}
            <kbd aria-hidden className="num rounded border border-border px-1 text-xs text-dim">
              {index + 1}
            </kbd>
          </label>
        );
      })}
    </fieldset>
  );
}
