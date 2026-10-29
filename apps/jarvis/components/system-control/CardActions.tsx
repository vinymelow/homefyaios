'use client';

import type { ApprovalCard, ApprovalDecision } from '@homefy/contracts';
import { useState } from 'react';
import { adjustDeliveryId, cardOffersAdjust, decisionErrorMessage } from '@/lib/decisions';
import { Button } from '../ui/button';
import { ReportFailure } from '../learning/ReportFailure';
import { useDecideApproval } from '../decisions/queries';

const CONFIRM: Record<ApprovalDecision, string> = {
  approve: 'Confirmar aprovação',
  reject: 'Confirmar rejeição',
  defer: 'Confirmar adiamento',
};

/**
 * Aprovar, Rejeitar e Adiar direto no bloco do departamento (M12; ADR-054 ponto 1), com a MESMA mutação da tela Decisões (`useDecideApproval`:
 * passkey quando o valor pede, `Idempotency-Key`, a reavaliação da política). Um clique ARMA, o segundo confirma: aprovar não tem "desfazer"
 * (§13.3). Cartões com escolha (concorrentes, imagens) e o "Aprender isto?" se respondem no cartão inteiro, onde a escolha existe.
 */
export function CardActions({ card, disabled }: { card: ApprovalCard; disabled: boolean }) {
  const decide = useDecideApproval(card.shortCode);
  const [armed, setArmed] = useState<ApprovalDecision | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const locked = disabled || decide.isPending;
  // "Aprovar ou Ajustar" (ADR-055 §2): numa entrega, no lugar de Rejeitar vai o "Ajustar" (o agente refaz com a observação do dono).
  const adjust = cardOffersAdjust(card.actionType);
  const adjustDelivery = adjust ? adjustDeliveryId(card.summary) : null;

  const send = () => {
    if (!armed) return;
    const decision = armed;
    setNotice(null);
    decide.mutate(
      { decision, note: '' },
      {
        onSuccess: (result) => {
          setArmed(null);
          setNotice(
            result.outcome === 'voided'
              ? `Anulada pela política: ${result.reason ?? 'os números mudaram'}. Nada será executado.`
              : null,
          );
        },
        onError: (error) => setNotice(decisionErrorMessage(error)),
      },
    );
  };

  return (
    <div className="flex flex-col gap-2" data-testid="sc-card-actions">
      {armed === null ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            data-testid="sc-approve"
            disabled={locked}
            onClick={() => setArmed('approve')}
          >
            Aprovar
          </Button>
          {adjust ? (
            adjustDelivery ? (
              <ReportFailure
                kind="artifact"
                id={adjustDelivery}
                label="Esta entrega"
                testId={`sc-${card.shortCode}`}
              />
            ) : null
          ) : (
            <Button
              size="sm"
              data-testid="sc-reject"
              disabled={locked}
              onClick={() => setArmed('reject')}
            >
              Rejeitar
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            data-testid="sc-defer"
            disabled={locked || card.defersLeft === 0}
            onClick={() => setArmed('defer')}
          >
            Adiar
          </Button>
        </div>
      ) : (
        <div
          role="group"
          aria-label="Confirmar a resposta"
          className="flex flex-wrap items-center gap-2"
        >
          <Button
            size="sm"
            variant={armed === 'reject' ? 'danger' : 'primary'}
            data-testid="sc-confirm"
            disabled={locked}
            autoFocus
            onClick={send}
          >
            {decide.isPending ? 'Enviando…' : CONFIRM[armed]}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            data-testid="sc-cancel"
            disabled={locked}
            onClick={() => setArmed(null)}
          >
            Voltar
          </Button>
        </div>
      )}
      {notice ? (
        <p role="alert" data-testid="sc-notice" className="text-sm text-attention">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
