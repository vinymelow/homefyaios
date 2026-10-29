import type { ApprovalCard } from '@homefy/contracts';
import Link from 'next/link';
import { formatCents } from '@/lib/format';

type TestCutoff = Extract<ApprovalCard['summary'], { kind: 'test_cutoff' }>;

/** ROAS em milésimos (3330) para texto com uma casa (3,3×). */
const roasText = (milli: number): string =>
  `${Math.trunc(milli / 1000)},${Math.round((milli % 1000) / 100)}×`;

/**
 * "Defina o corte do teste" (M12; ADR-055 §5; T-1210): os números medidos de um produto em teste. O dono define os três parâmetros do corte na
 * tela Ajustes, com a passkey; enquanto não os definir, nenhum veredicto sai (INV-011). Aprovar só reconhece; nada é gasto.
 */
export function TestCutoffSummary({ summary }: { summary: TestCutoff }) {
  return (
    <div data-testid="test-cutoff-summary" className="flex flex-col gap-2 text-sm">
      <ul data-testid="test-cutoff-numbers" className="flex flex-col gap-1">
        <li>
          <span className="text-dim">Gasto: </span>
          <span className="num">{formatCents(summary.spendCents)}</span>
        </li>
        <li>
          <span className="text-dim">Compras: </span>
          <span className="num">{summary.purchases}</span>
        </li>
        <li>
          <span className="text-dim">CPA: </span>
          <span className="num">
            {summary.cpaCents === null ? 'sem compras' : formatCents(summary.cpaCents)}
          </span>
        </li>
        <li>
          <span className="text-dim">ROAS: </span>
          <span className="num">
            {summary.roasMilli === null ? 'sem gasto' : roasText(summary.roasMilli)}
          </span>
        </li>
        <li>
          <span className="text-dim">Dias em teste: </span>
          <span className="num">{summary.daysInTest}</span>
        </li>
      </ul>
      <p className="text-dim">
        Defina o corte do teste em Ajustes (janela, verba e CPA ou ROAS) para o motor decidir se
        escala ou para. Aprovar só reconhece; nada é gasto.
      </p>
      <Link
        href="/ajustes"
        data-testid="test-cutoff-limits-link"
        className="w-fit underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        Abrir Ajustes para definir o corte
      </Link>
    </div>
  );
}
