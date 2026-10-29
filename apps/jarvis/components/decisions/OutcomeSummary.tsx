import type { ApprovalCard } from '@homefy/contracts';
import Link from 'next/link';
import { OUTCOME_LABEL } from '@/lib/decisions';
import { labelOf } from '@/lib/lookup';

type Outcome = Extract<ApprovalCard['summary'], { kind: 'outcome' }>;

/**
 * O cartão de um resultado terminal (M12; ADR-054 ponto 6): qual agente parou, a pergunta e o que falta. Tudo o que o agente escreveu entra como
 * TEXTO (INV-004). Aprovar pede a repetição da execução ("já resolvi"); rejeitar deixa parado; o caminho para corrigir o dado é o produto.
 */
export function OutcomeSummary({
  summary,
  productId,
}: {
  summary: Outcome;
  productId: string | null;
}) {
  return (
    <div data-testid="outcome-summary" className="flex flex-col gap-2 text-sm">
      <p>
        <span className="font-medium">{labelOf(OUTCOME_LABEL, summary.outcome)}</span>
        <span className="text-dim"> · {summary.agent} parou o fluxo</span>
      </p>
      <p data-testid="outcome-message" className="break-words">
        {summary.message}
      </p>
      {summary.missing.length > 0 ? (
        <div>
          <p className="text-dim">O que falta:</p>
          <ol data-testid="outcome-missing" className="list-decimal pl-5">
            {summary.missing.map((item, i) => (
              <li key={`${i}-${item.slice(0, 20)}`} className="break-words">
                {item}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <p className="text-dim">
        Aprovar = já resolvi, rode de novo. Rejeitar = deixar parado. Nada é publicado nem gasto
        fora do teto de IA do fluxo.
      </p>
      {productId ? (
        <Link
          href={`/pipeline/${productId}`}
          data-testid="outcome-product-link"
          className="w-fit underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          Abrir o produto para corrigir o que falta
        </Link>
      ) : null}
    </div>
  );
}
