/**
 * O estúdio de agentes pela API, a tela **Agentes** (M11; ADR-049 §6 e §7; IMPLEMENTATION §8.8 e §11.2; ROADMAP T-1108 e T-1109):
 *
 *   GET  /api/agents                 os cartões: agentes do pacote e criados, criações esperando o dono, pedidos de construção sem agente
 *   GET  /api/agents/:id             a ficha: o que faz, quem aciona, ferramentas (do código), o que não tem, conhecimento, lições, histórico,
 *                                    entregas e custo
 *   POST /api/agents/:id/requests    "Pedir mudança" (texto ou ditado): vai ao Instrutor, que devolve uma revisão (cartão) ou um pedido de construção
 *   POST /api/agents/requests        "Criar agente" (texto ou ditado): o Instrutor escreve a revisão `create` (cartão)
 *   POST /api/agents/:id/run         "Rodar" um agente criado pela tela com uma pergunta: a nota ou a proposta volta na ficha
 *   POST /api/agents/:id/disable     desativar (passkey recente): recusado quando um playbook depende do agente; nada se apaga
 *   POST /api/agents/:id/enable      reativar (passkey recente): desfaz a desativação
 *
 * A API não roda modelo: os pedidos vão às filas do `alfred-agents` (sem nova tentativa automática, INV-011). Cada pedido vai ao Ledger
 * (`agent.requested`); desativar e reativar gravam a revisão e a aplicam pelo mesmo aplicador do cartão (`learning/apply.ts`).
 */
import { CUSTOM_AGENT_ID } from '@homefy/contracts/agents';
import {
  StudioAccepted,
  StudioAgentDetail,
  StudioAgentId,
  StudioAgentsResponse,
  StudioRequest,
  StudioRunRequest,
  StudioToggleResponse,
} from '@homefy/contracts/studio';
import { ConflictError, NotFoundError, uuidv7 } from '@homefy/core';
import type { Pool, PoolClient } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { agentState, readCustomAgent } from '../../agents/custom';
import type { RevisionApplier } from '../../learning/apply';
import { LEARNING_QUEUES } from '../../learning/queues';
import {
  disableProblem,
  listStudioAgents,
  studioAgentDetail,
  type StudioDeps,
} from '../../learning/studio';
import { emit } from '../../ledger/emit';
import { contentHashOf } from '../../lib/canonical';
import type { JobQueue } from '../../lib/queue';
import type { AuthHooks } from '../auth-hooks';
import { runIdempotent } from '../idempotency';

export interface AgentRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
  applier: RevisionApplier;
  studio: StudioDeps;
  /** A fila (os pedidos ao Instrutor e ao agente criado). Ausente: os pedidos respondem que não dá agora. */
  jobs: JobQueue | null | undefined;
}

const Params = z.object({ id: StudioAgentId });

const isCustom = (id: string): boolean => CUSTOM_AGENT_ID.test(id);

/** O agente existe (do pacote, ou criado e aplicado)? */
async function assertKnown(db: PoolClient | Pool, deps: StudioDeps, id: string): Promise<void> {
  const known = isCustom(id)
    ? (await readCustomAgent(db, id)) !== null
    : deps.definitions.has(id as never);
  if (!known) throw new NotFoundError('agent.not_found', 'Agente não encontrado.');
}

function queueOf(deps: AgentRouteDeps): JobQueue {
  if (!deps.jobs) {
    throw new ConflictError(
      'agents.queue_unavailable',
      'A fila dos agentes não está ligada neste processo: o pedido não foi feito.',
    );
  }
  return deps.jobs;
}

async function recordRequest(
  tx: PoolClient,
  input: {
    requestId: string;
    agent: string | null;
    kind: 'change' | 'create' | 'run';
    channel: 'jarvis' | 'voice' | 'whatsapp';
    correlationId: string;
  },
): Promise<void> {
  await emit(tx, {
    type: 'agent.requested',
    subject: { type: 'agent', id: input.agent ?? input.requestId },
    actor: 'operator',
    payload: {
      requestId: input.requestId,
      agent: input.agent,
      kind: input.kind,
      channel: input.channel,
    },
    correlationId: input.correlationId,
    idempotencyKey: `agent-requested:${input.requestId}`,
  });
}

export function registerAgentRoutes(api: FastifyInstance, deps: AgentRouteDeps): void {
  const { pool, hooks, applier, studio } = deps;

  api.get('/agents', async () => StudioAgentsResponse.parse(await listStudioAgents(pool, studio)));

  api.get('/agents/:id', async (request) => {
    const { id } = Params.parse(request.params);
    return StudioAgentDetail.parse(await studioAgentDetail(pool, studio, id));
  });

  api.post('/agents/:id/requests', async (request, reply) => {
    const { id } = Params.parse(request.params);
    const body = StudioRequest.parse(request.body);
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/agents/${id}/requests`,
      body,
      async (tx) => {
        await assertKnown(tx, studio, id);
        if (id === 'A10') {
          throw new ConflictError(
            'agents.instructor_fixed',
            'O Instrutor não muda o próprio papel pela tela: isso é pedido ao agente de código (ADR-049 §8).',
          );
        }
        const requestId = uuidv7();
        const correlationId = uuidv7();
        await queueOf(deps).send(
          LEARNING_QUEUES.instruct,
          {
            kind: 'change_request',
            requestId,
            agent: id,
            text: body.text,
            channel: body.channel,
            correlationId,
          },
          { tx },
        );
        await recordRequest(tx, {
          requestId,
          agent: id,
          kind: 'change',
          channel: body.channel,
          correlationId,
        });
        return {
          status: 202,
          body: StudioAccepted.parse({
            requestId,
            detail: 'Pedido ao Instrutor. A mudança volta aqui como cartão para você aprovar.',
          }),
        };
      },
    );
  });

  api.post('/agents/requests', async (request, reply) => {
    const body = StudioRequest.parse(request.body);
    return runIdempotent(pool, request, reply, 'POST /api/agents/requests', body, async (tx) => {
      const requestId = uuidv7();
      const correlationId = uuidv7();
      await queueOf(deps).send(
        LEARNING_QUEUES.instruct,
        {
          kind: 'create_request',
          requestId,
          text: body.text,
          channel: body.channel,
          correlationId,
        },
        { tx },
      );
      await recordRequest(tx, {
        requestId,
        agent: null,
        kind: 'create',
        channel: body.channel,
        correlationId,
      });
      return {
        status: 202,
        body: StudioAccepted.parse({
          requestId,
          detail: 'Pedido ao Instrutor. O agente novo volta aqui como cartão para você aprovar.',
        }),
      };
    });
  });

  api.post('/agents/:id/run', async (request, reply) => {
    const { id } = Params.parse(request.params);
    const body = StudioRunRequest.parse(request.body);
    return runIdempotent(pool, request, reply, `POST /api/agents/${id}/run`, body, async (tx) => {
      if (!isCustom(id)) {
        throw new ConflictError(
          'agents.not_runnable',
          'Só um agente criado nesta tela roda sob demanda; os do pacote rodam nos fluxos deles.',
        );
      }
      await assertKnown(tx, studio, id);
      if ((await agentState(tx, id)).status === 'disabled') {
        throw new ConflictError(
          'agents.disabled',
          'Este agente está desativado. Reative para rodar.',
        );
      }
      const requestId = uuidv7();
      const correlationId = uuidv7();
      await queueOf(deps).send(
        LEARNING_QUEUES.run,
        { kind: 'custom_run', requestId, agent: id, question: body.question, correlationId },
        { tx },
      );
      await recordRequest(tx, {
        requestId,
        agent: id,
        kind: 'run',
        channel: 'jarvis',
        correlationId,
      });
      return {
        status: 202,
        body: StudioAccepted.parse({
          requestId,
          detail: 'Rodando. A resposta aparece em "Últimas entregas".',
        }),
      };
    });
  });

  api.post('/agents/:id/disable', async (request, reply) => {
    // A passkey ANTES de olhar o pedido (INV-015): desativar muda o que roda.
    await hooks.requireStrong(request);
    const { id } = Params.parse(request.params);
    return runIdempotent(pool, request, reply, `POST /api/agents/${id}/disable`, {}, async (tx) => {
      await assertKnown(tx, studio, id);
      const problem = disableProblem(id, studio.dependents.get(id) ?? []);
      if (problem) throw new ConflictError('agents.disable_refused', problem);
      if ((await agentState(tx, id)).status === 'disabled') {
        throw new ConflictError('agents.already_disabled', 'Este agente já está desativado.');
      }
      const revision = {
        agent: id,
        kind: 'disable' as const,
        scope: 'agent' as const,
        scope_ref: null,
        rule: null,
        changes: [],
        test_case: null,
        new_agent: null,
        feedback_id: null,
        owner_summary: `Desativar o ${id}: não recebe tarefa nova. Nada se apaga; dá para reativar.`,
      };
      const revisionId = uuidv7();
      await tx.query(
        `INSERT INTO agent_revisions (id, agent, kind, scope, scope_ref, paths, content, content_hash)
         VALUES ($1, $2, 'disable', 'agent', NULL, '{}', $3::jsonb, $4)`,
        [revisionId, id, JSON.stringify(revision), contentHashOf(revision)],
      );
      await applier.apply(tx, revisionId, 'jarvis');
      return {
        status: 200,
        body: StudioToggleResponse.parse({
          agent: id,
          status: 'disabled',
          revisionId,
          detail: 'Desativado. Nada foi apagado: a ficha, as tarefas e o Ledger ficam.',
        }),
      };
    });
  });

  api.post('/agents/:id/enable', async (request, reply) => {
    await hooks.requireStrong(request);
    const { id } = Params.parse(request.params);
    return runIdempotent(pool, request, reply, `POST /api/agents/${id}/enable`, {}, async (tx) => {
      await assertKnown(tx, studio, id);
      const { rows } = await tx.query<{ id: string }>(
        `SELECT r.id FROM agent_revisions r JOIN agent_revision_decisions d ON d.revision_id = r.id AND d.decision = 'applied'
          WHERE r.agent = $1 AND r.kind = 'disable'
            AND NOT EXISTS (SELECT 1 FROM agent_revisions u JOIN agent_revision_decisions ud ON ud.revision_id = u.id
                             WHERE u.reverts_revision_id = r.id AND ud.decision = 'applied')
          ORDER BY d.decided_at DESC LIMIT 1`,
        [id],
      );
      const disabled = rows[0];
      if (!disabled || (await agentState(tx, id)).status !== 'disabled') {
        throw new ConflictError('agents.not_disabled', 'Este agente não está desativado.');
      }
      const { undoRevisionId } = await applier.undo(tx, disabled.id, 'jarvis');
      return {
        status: 200,
        body: StudioToggleResponse.parse({
          agent: id,
          status: 'active',
          revisionId: undoRevisionId,
          detail: 'Reativado. Volta a receber tarefas.',
        }),
      };
    });
  });
}
