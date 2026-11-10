/**
 * "Reportar falha" (M11; ADR-049 §1; IMPLEMENTATION.md §8.8; ROADMAP T-1101): a queixa do dono sobre UMA entrega de agente. É o corpo de
 * `POST /api/feedback` e o que fica em `owner_feedback` (só-acréscimo). O texto é instrução do DONO para o agente que refaz a entrega; o que
 * ele citar de fora continua dado (INV-004).
 *
 * Fora do índice principal, como `insights` e `retention`: o Jarvis importa `@homefy/contracts/learning` só onde mostra o botão (INV-023).
 */
import { z } from 'zod';
import { Channel, Uuid } from './primitives';

const strict = z.strictObject;

/**
 * O que pode ser reportado: um artefato (produto pontuado, pesquisa, copy, página, brief, plano de anúncio), um vídeo (`creative`), uma imagem
 * de página (`page_asset`), a retro (`insight_report`), um rascunho de e-mail (`retention_draft`) ou qualquer tarefa de agente (`agent_task`).
 */
export const FEEDBACK_TARGET_KINDS = [
  'artifact',
  'creative',
  'page_asset',
  'insight_report',
  'retention_draft',
  'agent_task',
] as const;
export const FeedbackTargetKind = z.enum(FEEDBACK_TARGET_KINDS);
export type FeedbackTargetKind = z.infer<typeof FeedbackTargetKind>;

export const OwnerFeedback = strict({
  target: strict({ kind: FeedbackTargetKind, id: Uuid }),
  /** O que está errado, nas palavras do dono (digitado ou transcrito da voz). */
  text: z.string().trim().min(3, 'diga o que está errado').max(2_000),
  channel: Channel,
});
export type OwnerFeedback = z.infer<typeof OwnerFeedback>;

/**
 * O que aconteceu com a entrega reportada: `queued` = a versão seguinte foi pedida agora ao agente dono (pelo mesmo caminho que o dono usa para
 * pedi-la); `not_available` = refazer agora não cabe (há uma execução andando, a entrega não tem caminho de refazer), e a próxima versão daquela
 * entrega já leva a queixa. `detail` diz isso ao dono, curto, em português.
 */
export const FeedbackRedo = strict({
  status: z.enum(['queued', 'not_available']),
  detail: z.string().min(1).max(600),
});
export type FeedbackRedo = z.infer<typeof FeedbackRedo>;

/** `201` de `POST /api/feedback`: a queixa gravada, o agente dono da entrega e o refazer. */
export const FeedbackAccepted = strict({
  feedbackId: Uuid,
  /** O agente que fez a entrega, ou `null` se não deu para saber (então não há a quem ensinar). */
  agent: z
    .string()
    .regex(/^(A([0-9]|1[01])|U(0[1-9]|[1-9][0-9]))$/)
    .nullable(),
  redo: FeedbackRedo,
});
export type FeedbackAccepted = z.infer<typeof FeedbackAccepted>;

// --- O cartão "Aprender isto?" (T-1106, T-1107) ------------------------------------------------------------------

/** `POST /api/agents/revisions/:id/reject`: "2 Não" (sem `adjust`) ou "3 Ajustar" (o que mudar: o Instrutor propõe outra, com isto). */
export const RevisionRejectRequest = strict({
  note: z.string().trim().max(500).optional(),
  adjust: z.string().trim().min(3).max(2_000).optional(),
});
export type RevisionRejectRequest = z.infer<typeof RevisionRejectRequest>;

/**
 * O que aconteceu com a revisão: `applied` (vale a partir da próxima tarefa do agente), `rejected`, `regression` (não aplicada: um caso antigo
 * voltaria a falhar, `failedCase` diz qual) ou `adjusting` (rejeitada e pedida de novo ao Instrutor com o ajuste do dono).
 */
export const RevisionDecisionResponse = strict({
  revisionId: Uuid,
  /** `voided`: a política não deixou (a revisão já tinha sido decidida, o kill switch está no 3): nada mudou, `reason` diz por quê. */
  outcome: z.enum(['applied', 'rejected', 'regression', 'adjusting', 'voided']),
  reason: z.string().nullable(),
  failedCase: strict({ caseId: Uuid, input: z.string(), mustNot: z.string() }).nullable(),
  /** No "desfazer": a revisão inversa que foi gravada e aplicada. */
  undoRevisionId: Uuid.nullable(),
});
export type RevisionDecisionResponse = z.infer<typeof RevisionDecisionResponse>;
