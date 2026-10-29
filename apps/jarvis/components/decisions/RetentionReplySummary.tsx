import type { ApprovalCard } from '@homefy/contracts';

type Reply = Extract<ApprovalCard['summary'], { kind: 'retention_reply' }>;

/**
 * A resposta a uma dúvida pré-venda (M12; ADR-055 §6; T-1211): a pergunta do cliente e a resposta em inglês, as duas como TEXTO (INV-004).
 * Aprovar manda o executor enviar em modo FALSO; rejeitar deixa parado. Nada vai a cliente real no M12.
 */
export function RetentionReplySummary({ summary }: { summary: Reply }) {
  return (
    <div data-testid="retention-reply-summary" className="flex flex-col gap-2 text-sm">
      <div>
        <p className="text-dim">Dúvida do cliente ({summary.market}):</p>
        <p data-testid="reply-question" className="break-words">
          {summary.question}
        </p>
      </div>
      <div>
        <p className="text-dim">Resposta (inglês):</p>
        <p data-testid="reply-body" className="break-words">
          {summary.reply}
        </p>
      </div>
      <p className="text-dim">
        Aprovar envia a resposta (em modo falso no M12; nada vai a cliente real). Rejeitar deixa
        parado.
      </p>
    </div>
  );
}
