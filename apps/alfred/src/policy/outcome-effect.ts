/**
 * O efeito do cartão de um resultado terminal (`product.resolve_outcome`; M12, ADR-054 ponto 6, POL-OUTCOME-001). Aprovar quer dizer "já resolvi
 * (preenchi o custo, respondi a pergunta, confirmei o kit): rode de novo". A API então pede ao orquestrador a REPETIÇÃO da execução pelo mesmo
 * evento do botão Repetir (`run.control_requested`, comando `retry`, ator `operator`): ninguém executa nada aqui, o orquestrador relê o estado e
 * recusa com o motivo se a execução não está mais parada (INV-002, INV-009). Rejeitar não faz nada: a execução continua parada (INV-011).
 */
import { ResolveOutcomeTarget } from '@homefy/contracts/proposals';
import type { PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';
import type { ApprovalEffect, EffectResult } from './engine';
import type { StoredProposal } from './facts';

export const outcomeRetryEffect: ApprovalEffect = {
  // Nada é publicado nem gasto: a passkey vale pela regra geral do valor em risco, não por este efeito.
  strongVia: [],
  async onApprove(tx: PoolClient, proposal: StoredProposal): Promise<EffectResult> {
    const target = ResolveOutcomeTarget.safeParse(proposal.target);
    if (!target.success) {
      return {
        ok: false,
        ruleId: 'POL-OUTCOME-001',
        reason: 'O alvo do cartão não está legível: nada foi repetido.',
        facts: {},
      };
    }
    const { rows } = await tx.query<{ subject_id: string; correlation_id: string; state: string }>(
      `SELECT subject_id, correlation_id, state FROM workflow_runs WHERE id = $1`,
      [target.data.runId],
    );
    const run = rows[0];
    if (!run) {
      return {
        ok: false,
        ruleId: 'POL-OUTCOME-001',
        reason: 'A execução deste cartão não existe mais: nada foi repetido.',
        facts: { 'outcome.open': false },
      };
    }
    await emit(tx, {
      type: 'run.control_requested',
      subject: { type: 'product', id: run.subject_id },
      actor: 'operator',
      payload: {
        runId: target.data.runId,
        command: 'retry',
        note: `cartão do resultado (${proposal.id}) aprovado: já resolvido`,
      },
      correlationId: run.correlation_id,
      idempotencyKey: `run.control_requested:outcome:${proposal.id}`,
    });
    return { ok: true };
  },
  async onReject(): Promise<void> {
    // Rejeitar deixa a execução como está: parada, sem gastar nada (INV-011).
  },
};
