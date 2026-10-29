/**
 * O caso que o Instrutor (A10) lê (M11; ADR-049 §2; ROADMAP T-1104): a queixa do dono, a versão reprovada e a aprovada da mesma entrega; ou o
 * pedido de mudança; e, no "Ajustar" do cartão, a revisão anterior e o que o dono pediu para mudar nela. Lido do banco pelo runtime dos
 * agentes (`agents_rw` só lê estas tabelas). As versões são saída de agente: DADO, que a ferramenta entrega embrulhado em `untrusted`.
 */
import { AgentRevision, type InstructorJob } from '@homefy/contracts/agents';
import type { FeedbackTargetKind } from '@homefy/contracts/learning';
import type { Queryable } from '@homefy/db';
import { readDelivery, type Delivery } from './deliveries';

export interface LearningCase {
  mode: 'lesson' | 'change_request' | 'create_request';
  /** O agente a ensinar ou mudar; `null` ao criar um (T-1109: o número sai quando a revisão é gravada). */
  agent: string | null;
  feedback: {
    id: string;
    text: string;
    channel: string;
    createdAt: Date;
    target: { kind: FeedbackTargetKind; id: string };
  } | null;
  productId: string | null;
  /** A categoria do produto como está no catálogo (texto livre); o runtime a resolve para o arquivo de `knowledge/categories/`. */
  productCategory: string | null;
  rejected: Delivery | null;
  approved: Delivery | null;
  request: { id: string; text: string } | null;
  adjust: { revisionId: string; text: string; previous: AgentRevision } | null;
  /** O que o dono disse (a queixa, o pedido; o ajuste vem junto): vai no `owner_request` de um pedido de construção. */
  ownerText: string;
}

export class LearningCaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LearningCaseError';
  }
}

export async function loadLearningCase(db: Queryable, job: InstructorJob): Promise<LearningCase> {
  if (job.kind === 'create_request') {
    return {
      mode: 'create_request',
      agent: null,
      feedback: null,
      productId: null,
      productCategory: null,
      rejected: null,
      approved: null,
      request: { id: job.requestId, text: job.text },
      adjust: null,
      ownerText: job.text,
    };
  }
  if (job.kind === 'change_request') {
    return {
      mode: 'change_request',
      agent: job.agent,
      feedback: null,
      productId: null,
      productCategory: null,
      rejected: null,
      approved: null,
      request: { id: job.requestId, text: job.text },
      adjust: null,
      ownerText: job.text,
    };
  }

  const { rows } = await db.query<{
    id: string;
    target_kind: FeedbackTargetKind;
    target_id: string;
    agent: string | null;
    product_id: string | null;
    text: string;
    channel: string;
    created_at: Date;
    category: string | null;
  }>(
    `SELECT f.id, f.target_kind, f.target_id, f.agent, f.product_id, f.text, f.channel, f.created_at, p.category
       FROM owner_feedback f LEFT JOIN products p ON p.id = f.product_id
      WHERE f.id = $1`,
    [job.feedbackId],
  );
  const row = rows[0];
  if (!row) throw new LearningCaseError(`a queixa ${job.feedbackId} não existe`);
  if (row.agent === null) {
    throw new LearningCaseError(
      `a queixa ${job.feedbackId} não tem agente dono: não há quem ensinar`,
    );
  }
  const target = { kind: row.target_kind, id: row.target_id };
  const [rejected, approved] = await Promise.all([
    readDelivery(db, target),
    readDelivery(db, job.approved),
  ]);
  let adjust: LearningCase['adjust'] = null;
  if (job.adjust) {
    const previous = await db.query<{ content: unknown }>(
      'SELECT content FROM agent_revisions WHERE id = $1 AND feedback_id = $2',
      [job.adjust.revisionId, job.feedbackId],
    );
    const parsed = AgentRevision.safeParse(previous.rows[0]?.content);
    if (!parsed.success) {
      throw new LearningCaseError(`a revisão ${job.adjust.revisionId} não é desta queixa`);
    }
    adjust = { revisionId: job.adjust.revisionId, text: job.adjust.text, previous: parsed.data };
  }
  return {
    mode: 'lesson',
    agent: row.agent,
    feedback: {
      id: row.id,
      text: row.text,
      channel: row.channel,
      createdAt: row.created_at,
      target,
    },
    productId: row.product_id,
    productCategory: row.category,
    rejected,
    approved,
    request: null,
    adjust,
    ownerText: job.adjust ? `${row.text}\n\nAjuste: ${job.adjust.text}` : row.text,
  };
}
