/**
 * Aplicar, rejeitar e desfazer uma revisão de agente (M11; ADR-049 §3, §4 e §5; IMPLEMENTATION §8.8; ROADMAP T-1106 e T-1107). Roda na API
 * (`api_rw`, o único papel que grava `agent_revision_decisions` e `agent_eval_cases`), dentro da transação da resposta do dono:
 *
 *  - pelo cartão "Aprender isto?" (`agent.apply_revision`): o motor de políticas chama `onApprove`/`onReject` depois de conferir a resposta,
 *    venha ela do Jarvis (com passkey recente), do WhatsApp ou das rotas `/api/agents/revisions/:id/*`;
 *  - pelo "desfazer" (`undo`): grava a revisão inversa (`reverts_revision_id`) e a aplica do mesmo jeito.
 *
 * Aplicar = os casos de regressão do agente rodam com a camada nova (`evaluator.ts`); se um caso antigo voltaria a falhar, a revisão é REJEITADA
 * com o motivo `regression` (ator `system`, INV-011) e o cartão diz qual caso. Se passa, grava a decisão `applied`, o caso de teste da lição em
 * `agent_eval_cases` e o `agent.revision.applied` (INV-009): vale a partir da próxima tarefa do agente. Nada é apagado: desfazer é outra revisão.
 */
import { existsSync, readFileSync } from 'node:fs';
import { AgentRevision, type RevisionChange } from '@homefy/contracts/agents';
import { ApplyRevisionPayload } from '@homefy/contracts/proposals';
import { ConflictError, InvariantError, uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';
import { contentHashOf } from '../lib/canonical';
import { resourceRoot } from '../lib/resources';
import type { AssembledPrompt } from '../agents/prompts';
import { agentState, readCustomAgent } from '../agents/custom';
import { disableProblem } from '../agents/dependencies';
import type { ApprovalEffect, EffectResult } from '../policy/engine';
import type { StoredProposal } from '../policy/facts';
import { evaluateCandidate, StaticCaseJudge, type CaseJudge, type EvalCase } from './evaluator';

type Via = 'jarvis' | 'whatsapp' | 'voice';

/** A regra do motor que anula a aprovação quando um caso antigo voltaria a falhar (aparece no cartão e no Ledger). */
export const REGRESSION_RULE = 'LEARN-REGRESSION';

export type ApplyResult =
  { applied: true } | { applied: false; failed: EvalCase; detail: string; own: boolean };

interface RevisionRow {
  id: string;
  agent: string;
  kind: string;
  content_hash: string;
  content: unknown;
  reverts_revision_id: string | null;
  decision: 'applied' | 'rejected' | null;
}

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A frase do cartão quando a regressão segura a revisão. */
export function regressionReason(result: Extract<ApplyResult, { applied: false }>): string {
  return result.own
    ? `Não apliquei: ${result.detail}.`
    : `Não apliquei: o caso "${clip(result.failed.input, 120)}" voltaria a falhar (${clip(result.failed.mustNot, 160)}).`;
}

export interface RevisionApplierOptions {
  /** Os prompts base de cada agente (`assembleAll()`), os mesmos do processo dos agentes. */
  prompts: ReadonlyMap<string, AssembledPrompt>;
  /** Quem julga cada caso. Padrão: o estático (sem modelo); o modelo de verdade só no comando `alfred eval`. */
  judge?: CaseJudge;
  /** Raiz do repositório (os testes apontam para um sandbox). */
  root?: string;
  /** Os playbooks que dependem de cada agente (T-1109): desativar um deles é recusado, dizendo qual. */
  dependents?: ReadonlyMap<string, readonly string[]>;
}

export class RevisionApplier implements ApprovalEffect {
  /** No Jarvis (e na voz, que é o Jarvis falando), aplicar pede a passkey recente; pelo WhatsApp vale a resposta registrada (ADR-049 §3). */
  readonly strongVia: readonly Via[] = ['jarvis', 'voice'];
  readonly #prompts: ReadonlyMap<string, AssembledPrompt>;
  readonly #judge: CaseJudge;
  readonly #root: string | undefined;
  readonly #dependents: ReadonlyMap<string, readonly string[]>;

  constructor(options: RevisionApplierOptions) {
    this.#prompts = options.prompts;
    this.#judge = options.judge ?? new StaticCaseJudge();
    this.#root = options.root;
    this.#dependents = options.dependents ?? new Map();
  }

  // --- O cartão (o motor de políticas chama) ------------------------------------------------------------------------

  async onApprove(
    tx: PoolClient,
    proposal: StoredProposal,
    input: { via: Via },
  ): Promise<EffectResult> {
    const payload = ApplyRevisionPayload.parse(proposal.payload);
    const result = await this.apply(tx, payload.revisionId, input.via);
    if (result.applied) return { ok: true };
    return {
      ok: false,
      ruleId: REGRESSION_RULE,
      reason: regressionReason(result),
      facts: { 'regression.case_id': result.failed.id, 'regression.own': result.own },
    };
  }

  async onReject(tx: PoolClient, proposal: StoredProposal, input: { via: Via }): Promise<void> {
    const payload = ApplyRevisionPayload.parse(proposal.payload);
    await this.reject(tx, payload.revisionId, input.via);
  }

  // --- As três operações ----------------------------------------------------------------------------------------------

  /** Roda a regressão e aplica, ou rejeita com o motivo `regression`. Uma revisão por agente de cada vez (a camada é uma fila). */
  async apply(tx: PoolClient, revisionId: string, via: Via): Promise<ApplyResult> {
    const revision = await this.#lock(tx, revisionId);
    if (revision.decision !== null) {
      throw new ConflictError('revision.already_decided', 'Esta revisão já foi decidida.');
    }
    const content = AgentRevision.parse(revision.content);
    // Criar, desativar e reativar não mudam o texto de um agente existente: mudam o registro (T-1109; nada se apaga).
    if (content.kind === 'create' || content.kind === 'disable' || content.kind === 'enable') {
      await this.#applyRegistry(tx, revision, content, via);
      return { applied: true };
    }
    // A base: um agente do pacote, ou um criado pela tela (a revisão `create` dele).
    const base =
      this.#prompts.get(revision.agent) ?? (await readCustomAgent(tx, revision.agent))?.prompt;
    if (!base) {
      throw new ConflictError(
        'revision.agent_unknown',
        `O agente ${revision.agent} não existe (ou foi criado e ainda não aplicado).`,
      );
    }
    const root = this.#root ?? resourceRoot();
    const evaluation = await evaluateCandidate(
      tx,
      base,
      {
        id: revision.id,
        agent: revision.agent,
        contentHash: revision.content_hash,
        content,
        revertsRevisionId: revision.reverts_revision_id,
      },
      this.#judge,
      (path) => {
        const full = `${root}/${path}`;
        return existsSync(full) ? readFileSync(full, 'utf8') : null;
      },
    );

    if (!evaluation.ok) {
      await this.#decide(tx, revision, 'rejected', 'regression', via);
      await emit(tx, {
        type: 'agent.revision.rejected',
        subject: { type: 'agent_revision', id: revision.id },
        actor: 'system',
        payload: {
          revisionId: revision.id,
          agent: revision.agent,
          kind: content.kind,
          reason: 'regression',
        },
        idempotencyKey: `agent-revision-decided:${revision.id}`,
      });
      return {
        applied: false,
        failed: evaluation.failed,
        detail: evaluation.detail,
        own: evaluation.own,
      };
    }

    await this.#decide(tx, revision, 'applied', 'owner', via);
    if (content.kind === 'lesson' && content.test_case) {
      await tx.query(
        `INSERT INTO agent_eval_cases (id, agent, revision_id, input, must_not, expected) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          uuidv7(),
          revision.agent,
          revision.id,
          content.test_case.input,
          content.test_case.must_not,
          content.test_case.expected,
        ],
      );
    }
    await emit(tx, {
      type: 'agent.revision.applied',
      subject: { type: 'agent_revision', id: revision.id },
      actor: 'operator',
      payload: {
        revisionId: revision.id,
        agent: revision.agent,
        kind: content.kind,
        revertsRevisionId: revision.reverts_revision_id,
      },
      idempotencyKey: `agent-revision-decided:${revision.id}`,
    });
    return { applied: true };
  }

  /** "Não": a revisão não será aplicada (o dono disse). */
  async reject(tx: PoolClient, revisionId: string, via: Via): Promise<void> {
    const revision = await this.#lock(tx, revisionId);
    if (revision.decision !== null) {
      throw new ConflictError('revision.already_decided', 'Esta revisão já foi decidida.');
    }
    const content = AgentRevision.parse(revision.content);
    await this.#decide(tx, revision, 'rejected', 'owner', via);
    await emit(tx, {
      type: 'agent.revision.rejected',
      subject: { type: 'agent_revision', id: revision.id },
      actor: 'operator',
      payload: {
        revisionId: revision.id,
        agent: revision.agent,
        kind: content.kind,
        reason: 'owner',
      },
      idempotencyKey: `agent-revision-decided:${revision.id}`,
    });
  }

  /**
   * Desfazer (ADR-049 §4): grava a revisão INVERSA de uma aplicada (edição com `reverts_revision_id`) e a aplica, com a mesma regressão (o caso
   * da revisão desfeita deixa de valer). Nada é apagado (INV-009). Só uma revisão aplicada e ainda não desfeita.
   */
  async undo(
    tx: PoolClient,
    revisionId: string,
    via: Via,
  ): Promise<{ undoRevisionId: string; result: ApplyResult }> {
    const revision = await this.#lock(tx, revisionId);
    if (revision.decision !== 'applied') {
      throw new ConflictError('revision.not_applied', 'Só se desfaz uma revisão aplicada.');
    }
    const undone = await tx.query(
      `SELECT 1 FROM agent_revisions u JOIN agent_revision_decisions d ON d.revision_id = u.id AND d.decision = 'applied'
        WHERE u.reverts_revision_id = $1`,
      [revisionId],
    );
    if (undone.rows.length > 0) {
      throw new ConflictError('revision.already_undone', 'Esta revisão já foi desfeita.');
    }
    const content = AgentRevision.parse(revision.content);
    // Desfazer uma desativação é reativar (a revisão `enable`, sem texto, T-1109).
    if (content.kind === 'disable') return this.#reenable(tx, revision, content, via);
    if (content.kind !== 'lesson' && content.kind !== 'edit') {
      throw new ConflictError(
        'revision.not_undoable',
        'Só se desfaz uma lição, uma edição ou uma desativação.',
      );
    }
    const changes = inverseChanges(content.changes);
    if (changes.length === 0) {
      throw new ConflictError('revision.not_undoable', 'Esta revisão não mudou texto nenhum.');
    }
    const inverse = AgentRevision.parse({
      agent: content.agent,
      kind: 'edit',
      scope: content.scope,
      scope_ref: content.scope_ref,
      rule: null,
      changes,
      test_case: null,
      new_agent: null,
      feedback_id: null,
      owner_summary: clip(`Desfazer: ${content.owner_summary}`, 400),
    });
    const id = uuidv7();
    await tx.query(
      `INSERT INTO agent_revisions (id, agent, kind, scope, scope_ref, paths, content, content_hash, reverts_revision_id)
       VALUES ($1, $2, 'edit', $3, $4, $5, $6::jsonb, $7, $8)`,
      [
        id,
        revision.agent,
        inverse.scope,
        inverse.scope_ref,
        [...new Set(changes.map((c) => c.path))],
        JSON.stringify(inverse),
        contentHashOf(inverse),
        revisionId,
      ],
    );
    return { undoRevisionId: id, result: await this.apply(tx, id, via) };
  }

  /**
   * Criar, desativar e reativar (T-1109; ADR-049 §7): uma linha nova em `agent_registry`, a decisão `applied` e os eventos. Criar exige o nome de
   * arquivo livre; desativar exige o agente ativo e sem playbook que dependa dele (a recusa diz qual); reativar, o agente desativado.
   */
  async #applyRegistry(
    tx: PoolClient,
    revision: RevisionRow,
    content: AgentRevision,
    via: Via,
  ): Promise<void> {
    const agent = revision.agent;
    if (content.kind === 'create') {
      const created = content.new_agent;
      if (!created)
        throw new InvariantError(`a revisão ${revision.id} é um create sem agente novo`);
      const taken = await tx.query(
        `SELECT 1 FROM agent_registry WHERE action = 'created' AND (slug = $1 OR agent = $2)`,
        [created.slug, agent],
      );
      if (
        taken.rows.length > 0 ||
        [...this.#prompts.values()].some((p) => p.name === created.slug)
      ) {
        throw new ConflictError(
          'agent.slug_taken',
          `O nome "${created.slug}" já é de outro agente: peça de novo com outro nome.`,
        );
      }
      await this.#decide(tx, revision, 'applied', 'owner', via);
      await tx.query(
        `INSERT INTO agent_registry (id, agent, action, slug, output_contract, revision_id) VALUES ($1, $2, 'created', $3, $4, $5)`,
        [uuidv7(), agent, created.slug, created.output_contract, revision.id],
      );
      await this.#emitApplied(tx, revision, content);
      await emit(tx, {
        type: 'agent.created',
        subject: { type: 'agent', id: agent },
        actor: 'operator',
        payload: {
          agentId: agent,
          revisionId: revision.id,
          slug: created.slug,
          outputContract: created.output_contract,
        },
        idempotencyKey: `agent-created:${revision.id}`,
      });
      return;
    }
    const state = await agentState(tx, agent);
    if (content.kind === 'disable') {
      const problem = disableProblem(agent, this.#dependents.get(agent) ?? []);
      if (problem) throw new ConflictError('agent.disable_refused', problem);
      if (state.status === 'disabled') {
        throw new ConflictError('agent.already_disabled', 'Este agente já está desativado.');
      }
    } else if (state.status !== 'disabled') {
      throw new ConflictError('agent.not_disabled', 'Este agente não está desativado.');
    }
    const action = content.kind === 'disable' ? 'disabled' : 'enabled';
    await this.#decide(tx, revision, 'applied', 'owner', via);
    await tx.query(
      `INSERT INTO agent_registry (id, agent, action, revision_id) VALUES ($1, $2, $3, $4)`,
      [uuidv7(), agent, action, revision.id],
    );
    await this.#emitApplied(tx, revision, content);
    await emit(tx, {
      type: content.kind === 'disable' ? 'agent.disabled' : 'agent.enabled',
      subject: { type: 'agent', id: agent },
      actor: 'operator',
      payload: { agentId: agent, revisionId: revision.id },
      idempotencyKey: `agent-${action}:${revision.id}`,
    });
  }

  async #emitApplied(tx: PoolClient, revision: RevisionRow, content: AgentRevision): Promise<void> {
    await emit(tx, {
      type: 'agent.revision.applied',
      subject: { type: 'agent_revision', id: revision.id },
      actor: 'operator',
      payload: {
        revisionId: revision.id,
        agent: revision.agent,
        kind: content.kind,
        revertsRevisionId: revision.reverts_revision_id,
      },
      idempotencyKey: `agent-revision-decided:${revision.id}`,
    });
  }

  /** Reativar = desfazer a desativação: grava a revisão `enable` (sem texto) que aponta a `disable` e a aplica. Nada se apaga. */
  async #reenable(
    tx: PoolClient,
    revision: RevisionRow,
    content: AgentRevision,
    via: Via,
  ): Promise<{ undoRevisionId: string; result: ApplyResult }> {
    const inverse = AgentRevision.parse({
      agent: content.agent,
      kind: 'enable',
      scope: 'agent',
      scope_ref: null,
      rule: null,
      changes: [],
      test_case: null,
      new_agent: null,
      feedback_id: null,
      owner_summary: clip(`Reativar o ${revision.agent}: volta a receber tarefas.`, 400),
    });
    const id = uuidv7();
    await tx.query(
      `INSERT INTO agent_revisions (id, agent, kind, scope, scope_ref, paths, content, content_hash, reverts_revision_id)
       VALUES ($1, $2, 'enable', 'agent', NULL, '{}', $3::jsonb, $4, $5)`,
      [id, revision.agent, JSON.stringify(inverse), contentHashOf(inverse), revision.id],
    );
    return { undoRevisionId: id, result: await this.apply(tx, id, via) };
  }

  /** Lê a revisão e trava o agente dela até o fim da transação (duas aplicações do mesmo agente não se cruzam). */
  async #lock(tx: PoolClient, revisionId: string): Promise<RevisionRow> {
    const read = async () =>
      (
        await tx.query<RevisionRow>(
          `SELECT r.id, r.agent, r.kind, r.content_hash, r.content, r.reverts_revision_id, d.decision
             FROM agent_revisions r LEFT JOIN agent_revision_decisions d ON d.revision_id = r.id
            WHERE r.id = $1`,
          [revisionId],
        )
      ).rows[0];
    const first = await read();
    if (!first) throw new InvariantError(`a revisão ${revisionId} não existe`);
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `agent-revision:${first.agent}`,
    ]);
    return (await read()) as RevisionRow;
  }

  async #decide(
    tx: PoolClient,
    revision: RevisionRow,
    decision: 'applied' | 'rejected',
    reason: 'owner' | 'regression',
    via: Via,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO agent_revision_decisions (id, revision_id, decision, reason, channel) VALUES ($1, $2, $3, $4, $5)`,
      [uuidv7(), revision.id, decision, reason, via],
    );
  }
}

/**
 * As mudanças que desfazem outras, na ordem inversa: o que foi acrescentado sai; o trecho trocado volta; o que foi removido volta ao fim do
 * arquivo (o lugar exato não existe mais no texto). Mudança vazia não tem o que desfazer.
 */
export function inverseChanges(changes: readonly RevisionChange[]): RevisionChange[] {
  return [...changes].reverse().flatMap((c): RevisionChange[] => {
    if (c.after === '' && c.before === '') return [];
    if (c.before === '') return [{ path: c.path, before: c.after.trim(), after: '' }];
    if (c.after === '') return [{ path: c.path, before: '', after: c.before }];
    return [{ path: c.path, before: c.after, after: c.before }];
  });
}
