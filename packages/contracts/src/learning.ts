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
