/**
 * O que é uma "entrega" de agente para o aprendizado (M11; ADR-049 §1 e §2; IMPLEMENTATION §8.8): o alvo de uma queixa (`owner_feedback`) e
 * de uma aprovação. Uma entrega tem um DONO (o agente que a fez), uma LINHA (o que a versão seguinte substitui: o mesmo tipo de artefato do
 * mesmo produto, o mesmo fluxo de e-mail, a mesma posição de imagem da página) e uma ordem dentro da linha. "Uma versão posterior da mesma
 * entrega foi aprovada" quer dizer: outra entrega da MESMA linha, criada depois da reportada, que o dono aprovou.
 *
 * Só leitura, por qualquer papel que lê as tabelas de entrega (API, agentes e agendador). O conteúdo devolvido é saída de agente: DADO, nunca
 * instrução (INV-004); quem o mostra a um modelo o embrulha em `untrusted`.
 */
import type { FeedbackTargetKind } from '@homefy/contracts/learning';
import type { Queryable } from '@homefy/db';

export interface Delivery {
  kind: FeedbackTargetKind;
  id: string;
  /** O agente que fez a entrega (o da tarefa que a produziu), ou `null` se não deu para saber. */
  agent: string | null;
  /** O produto, quando a entrega é de um produto (a retro e o e-mail são da loja). */
  productId: string | null;
  /** A linha da entrega: duas entregas da mesma linha são versões da mesma coisa. */
  line: string;
  /** A versão dentro da linha (o número do artefato ou do rascunho); `null` quando a ordem é só a data. */
  version: number | null;
  createdAt: Date;
  /** O conteúdo da entrega (saída de agente, DADO). */
  content: unknown;
}

/** O dono de cada tipo de entrega que não tem tarefa própria: o vídeo sai do roteiro do A6; a imagem da página, do roteiro visual do A3. */
const OWNER_OF = { creative: 'A6', page_asset: 'A3' } as const;

/** Uma entrega pelo alvo da queixa ou da aprovação; `null` se não existe. */
export async function readDelivery(
  db: Queryable,
  target: { kind: FeedbackTargetKind; id: string },
): Promise<Delivery | null> {
  switch (target.kind) {
    case 'artifact': {
      const { rows } = await db.query<{
        product_id: string;
        kind: string;
        version: number;
        created_at: Date;
        content: unknown;
        agent: string | null;
      }>(
        `SELECT a.product_id, a.kind, a.version, a.created_at, a.content, t.agent
           FROM artifacts a LEFT JOIN agent_tasks t ON t.id = a.produced_by_task
          WHERE a.id = $1`,
        [target.id],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        ...target,
        agent: row.agent,
        productId: row.product_id,
        line: `artifact:${row.product_id}:${row.kind}`,
        version: row.version,
        createdAt: row.created_at,
        content: row.content,
      };
    }
    case 'retention_draft': {
      const { rows } = await db.query<{
        flow: string;
        version: number;
        created_at: Date;
        content: unknown;
        agent: string | null;
      }>(
        `SELECT d.flow, d.version, d.created_at, d.content, t.agent
           FROM retention_drafts d LEFT JOIN agent_tasks t ON t.id = d.produced_by_task
          WHERE d.id = $1`,
        [target.id],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        ...target,
        agent: row.agent ?? 'A9',
        productId: null,
        line: `retention:${row.flow}`,
        version: row.version,
        createdAt: row.created_at,
        content: row.content,
      };
    }
    case 'insight_report': {
      const { rows } = await db.query<{
        kind: string;
        created_at: Date;
        content: unknown;
        agent: string | null;
      }>(
        `SELECT r.kind, r.created_at, r.content, t.agent
           FROM insight_reports r LEFT JOIN agent_tasks t ON t.id = r.produced_by_task
          WHERE r.id = $1`,
        [target.id],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        ...target,
        agent: row.agent ?? 'A8',
        productId: null,
        line: `insight:${row.kind}`,
        version: null,
        createdAt: row.created_at,
        content: row.content,
      };
    }
    case 'creative': {
      const { rows } = await db.query<{
        product_id: string;
        concept_id: string;
        hook_id: string;
        brief_artifact_id: string;
        created_at: Date;
      }>(
        `SELECT product_id, concept_id, hook_id, brief_artifact_id, created_at FROM creatives WHERE id = $1`,
        [target.id],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        ...target,
        agent: OWNER_OF.creative,
        productId: row.product_id,
        line: `creative:${row.product_id}`,
        version: null,
        createdAt: row.created_at,
        content: {
          concept_id: row.concept_id,
          hook_id: row.hook_id,
          brief_artifact_id: row.brief_artifact_id,
        },
      };
    }
    case 'page_asset': {
      const { rows } = await db.query<{
        product_id: string;
        slot: string;
        purpose: string;
        alt: string;
        section: string;
        created_at: Date;
      }>(
        `SELECT product_id, slot, purpose, alt, section, created_at FROM page_assets WHERE id = $1`,
        [target.id],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        ...target,
        agent: OWNER_OF.page_asset,
        productId: row.product_id,
        line: `page_asset:${row.product_id}:${row.slot}`,
        version: null,
        createdAt: row.created_at,
        content: { slot: row.slot, section: row.section, purpose: row.purpose, alt: row.alt },
      };
    }
    case 'agent_task': {
      const { rows } = await db.query<{
        agent: string;
        product_id: string | null;
        created_at: Date;
        output: unknown;
      }>(`SELECT agent, product_id, created_at, output FROM agent_tasks WHERE id = $1`, [
        target.id,
      ]);
      const row = rows[0];
      if (!row) return null;
      return {
        ...target,
        agent: row.agent,
        productId: row.product_id,
        line: `task:${row.agent}:${row.product_id ?? 'store'}`,
        version: null,
        createdAt: row.created_at,
        content: row.output,
      };
    }
  }
}

/** A entrega que `later` substitui veio antes dela, na mesma linha? (A versão vence a data quando as duas têm número.) */
export function isLaterVersion(earlier: Delivery, later: Delivery): boolean {
  if (earlier.line !== later.line || earlier.id === later.id) return false;
  if (earlier.version !== null && later.version !== null) return later.version > earlier.version;
  return later.createdAt.getTime() > earlier.createdAt.getTime();
}
