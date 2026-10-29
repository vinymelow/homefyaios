'use client';

import type { FeedbackTargetKind } from '@homefy/contracts/learning';
import { Flag } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Button } from '../ui/button';

// O diálogo (com o contrato e a mutação) só é baixado quando o dono clica: o botão fica fora dos 250 KB da primeira carga (INV-023).
const ReportDialog = lazy(() =>
  import('./ReportDialog').then((m) => ({ default: m.ReportDialog })),
);

/**
 * "Reportar falha" (M11; ADR-049 §1; T-1105): em toda entrega de agente. O dono diz, por texto ou ditando, o que está errado; a queixa vai ao
 * Ledger e a entrega volta ao agente que a fez, com a queixa como instrução dele. Quando o dono aprovar uma versão posterior, o Instrutor propõe
 * a lição (cartão "Aprender isto?"). `testId` diferencia os botões de uma mesma tela.
 */
export function ReportFailure({
  kind,
  id,
  label,
  testId,
}: {
  kind: FeedbackTargetKind;
  id: string;
  /** O que é a entrega, curto ("o rascunho de reconquista"): entra no título do diálogo. */
  label: string;
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <Button
        size="sm"
        variant="ghost"
        data-testid={`report-${testId}`}
        onClick={() => {
          setResult(null);
          setOpen(true);
        }}
      >
        <Flag aria-hidden className="size-4" />
        Reportar falha
      </Button>
      {result ? (
        <p role="status" className="text-sm text-dim" data-testid={`report-result-${testId}`}>
          {result}
        </p>
      ) : null}
      {open ? (
        <Suspense fallback={null}>
          <ReportDialog
            kind={kind}
            id={id}
            label={label}
            testId={testId}
            onDone={(text) => {
              setResult(text);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
