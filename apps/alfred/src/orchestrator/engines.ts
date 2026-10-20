/**
 * Os motores dos passos `engine` (M5; ADR-041 ponto 2; IMPLEMENTATION.md §7.2). Um motor é código determinístico: sem modelo e sem
 * credencial, roda no `alfred-scheduler` como `scheduler_rw` e dentro da MESMA transação em que o orquestrador avança a execução,
 * então o que o motor grava e o passo que o conta existem juntos ou não existem (INV-009). O orquestrador continua "burro": o que
 * muda é só a forma de esperar.
 *
 *   - `start` faz o trabalho de entrada, na mesma transação que cria o passo. Idempotente: o dono pode mandar repetir o passo.
 *     Se não dá para começar (falta o brief auditado, por exemplo), lança `EngineRefusal` ANTES de gravar qualquer coisa e o passo
 *     termina `failed` com a frase; qualquer outro erro é defeito de infraestrutura, desfaz o avanço inteiro e o job tenta de novo;
 *   - `settle` lê o mundo a cada avanço (um evento, ou a varredura de 1 minuto) e diz se terminou: `waiting`, `done` ou `failed`.
 *     Sem efeito colateral além de gravar o que ele mesmo decide; barato, porque roda a cada avanço.
 *
 * A lista de motores é fechada (`ENGINE_IDS`, no contrato do playbook): um playbook escolhe um destes, não inventa.
 */
import type { ProductStage } from '@homefy/contracts';
import type { ArtifactRef } from '@homefy/contracts/agents';
import type { EngineId } from '@homefy/contracts/playbook';
import type { Queryable } from '@homefy/db';
import type { StepOutcome } from './resolve';
import type { RunRow } from './store';

export interface EngineContext {
  /** A transação do avanço, com a execução travada: tudo o que o motor grava vai junto com o passo. */
  tx: Queryable;
  run: RunRow;
  /** O passo desta chamada (a tentativa conta cada vez que o dono mandou repetir). */
  step: { id: string; key: string; attempt: number };
  /** A versão mais recente que cada passo de que este depende (`needs`) produziu. */
  inputs: readonly ArtifactRef[];
  /** O instante do avanço (o relógio do orquestrador, que os testes fixam). */
  now: Date;
  /** O evento que acordou o orquestrador, quando houve (vai em `causation_id` dos eventos que o motor emitir). */
  cause: string | undefined;
}

/**
 * Por que um motor que espera uma proposta (`creatives.approve_round`) falhou: a política a negou, o dono a rejeitou ou ela venceu. O
 * orquestrador usa o motivo de bloqueio que já tem para o passo de proposta (`proposal_denied`, `proposal_rejected`, `proposal_expired`).
 */
export type EngineProposalFailure = 'denied' | 'rejected' | 'expired';

export type EngineSettled =
  /** Ainda não terminou: o passo continua e o próximo avanço olha de novo. */
  | { state: 'waiting' }
  /** Terminou. `stage` é o estágio em que o produto fica (o motor sabe se o resultado foi o esperado). */
  | {
      state: 'done';
      outcome: StepOutcome;
      stage?: { to: ProductStage; reason: string };
    }
  /**
   * Não conseguiu: a execução para em BLOCKED com esta frase (em português, para o dono). Sem `failure`, é falha do próprio motor
   * (`engine_failed`); com ele, é o desfecho de uma proposta que o motor abriu.
   */
  | { state: 'failed'; message: string; failure?: EngineProposalFailure };

export interface StepEngine {
  readonly id: EngineId;
  /**
   * O passo espera pelo sistema (`system`: a produção de vídeos anda sozinha, e o prazo do SLA conta) ou pelo dono (`owner`: a
   * revisão leva o tempo que ele levar, e o SLA não conta). Decide o estado do passo e da execução enquanto o motor espera.
   */
  readonly waitsFor: 'system' | 'owner';
  start(ctx: EngineContext): Promise<void>;
  settle(ctx: EngineContext): Promise<EngineSettled>;
  /**
   * O dono cancelou a execução com este passo em andamento (G-126): o que ainda não custou nada deixa de acontecer, na mesma transação do
   * cancelamento. O que já está em curso (um vídeo que o provedor já aceitou) não se desfaz: o dinheiro já saiu.
   */
  cancel?(ctx: EngineContext): Promise<void>;
}

/** O motor não pode começar este passo: a frase vai ao dono. Lançar ANTES de gravar qualquer coisa. */
export class EngineRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineRefusal';
  }
}

export type EngineRegistry = ReadonlyMap<EngineId, StepEngine>;

export function engineRegistry(engines: readonly StepEngine[]): EngineRegistry {
  const byId = new Map<EngineId, StepEngine>();
  for (const engine of engines) {
    if (byId.has(engine.id)) throw new Error(`o motor ${engine.id} foi registrado duas vezes`);
    byId.set(engine.id, engine);
  }
  return byId;
}
