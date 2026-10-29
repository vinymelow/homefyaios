/**
 * O Instrutor (A10; M11; ADR-049 §2, §6 e §8; IMPLEMENTATION.md §8.8; ROADMAP T-1104): a entrada da tarefa dele (`InstructorJob`, a fila
 * `learning.instruct`) e a saída (`InstructorOutput`).
 *
 * O Instrutor nunca aplica nada (INV-001): devolve UMA revisão de texto (`AgentRevision`, que o dono aprova no cartão "Aprender isto?") ou UM
 * pedido de construção (`BuildRequest`, para o agente de código) quando o pedido toca o que não é texto de agente (política, teto, invariante,
 * ferramenta, modelo, credencial). A saída é JSON validado pelo contrato (INV-005); o runtime ainda confere as regras de domínio.
 */
import { z } from 'zod';
import { FeedbackTargetKind } from '../learning';
import { Channel, Uuid } from '../primitives';
import { AgentRevision, BuildRequest, RevisableAgentId } from './agent-revision';

const strict = z.strictObject;

/** O que o Instrutor fez: uma revisão para o dono aprovar, ou um pedido de construção (a tela não faz). */
export const INSTRUCTOR_OUTCOMES = ['revision', 'build_request'] as const;

/**
 * Um objeto só na raiz (o SDK recebe o JSON Schema como `outputFormat`, que pede um objeto): `outcome` diz qual dos dois campos vem, e o outro
 * é `null`. O tipo do TypeScript é a união, para quem lê não esquecer o `null`.
 */
export const InstructorOutput = strict({
  outcome: z.enum(INSTRUCTOR_OUTCOMES),
  revision: AgentRevision.nullable(),
  build_request: BuildRequest.nullable(),
}).superRefine((out, ctx) => {
  if (out.outcome === 'revision' && (out.revision === null || out.build_request !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['revision'],
      message: 'outcome "revision": traga a revisão e build_request null',
    });
  }
  if (out.outcome === 'build_request' && (out.build_request === null || out.revision !== null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['build_request'],
      message: 'outcome "build_request": traga o pedido e revision null',
    });
  }
}) as unknown as z.ZodType<InstructorOutput>;
export type InstructorOutput =
  | { outcome: 'revision'; revision: AgentRevision; build_request: null }
  | { outcome: 'build_request'; revision: null; build_request: BuildRequest };

/** "3 Ajustar" no cartão da lição: a revisão que o dono não quis como estava e o que ele pediu para mudar (instrução do dono). */
export const InstructorAdjust = strict({
  revisionId: Uuid,
  text: z.string().trim().min(3).max(2_000),
});
export type InstructorAdjust = z.infer<typeof InstructorAdjust>;

/**
 * O pedido ao Instrutor (`lesson`, `change_request` ou `create_request`). Só ids e o texto do dono: o runtime lê o resto do banco (a queixa, a versão reprovada, a aprovada, os arquivos do
 * agente). Quem enfileira: o agendador (`lesson`, quando uma versão posterior da entrega foi aprovada) e a API (`change_request`, e o "Ajustar").
 */
export const InstructorJob = z.discriminatedUnion('kind', [
  strict({
    kind: z.literal('lesson'),
    /** A queixa (`owner_feedback.id`). */
    feedbackId: Uuid,
    /** A versão da mesma entrega que o dono aprovou depois da queixa. */
    approved: strict({ kind: FeedbackTargetKind, id: Uuid }),
    /** O "Ajustar" do cartão: a revisão anterior e o que mudar; `null` na primeira proposta. */
    adjust: InstructorAdjust.nullable(),
    correlationId: Uuid,
  }),
  strict({
    /** "Criar agente" na tela (T-1109): o Instrutor escreve a revisão `create` (o código escolhe o número `U01`… ao gravar). */
    kind: z.literal('create_request'),
    requestId: Uuid,
    text: z.string().trim().min(3).max(2_000),
    channel: Channel,
    correlationId: Uuid,
  }),
  strict({
    kind: z.literal('change_request'),
    /** Identifica o pedido: o mesmo pedido não roda duas vezes. */
    requestId: Uuid,
    agent: RevisableAgentId,
    /** O pedido do dono (texto ou transcrição de voz): instrução do dono; o que ele citar de fora continua dado (INV-004). */
    text: z.string().trim().min(3).max(2_000),
    channel: Channel,
    correlationId: Uuid,
  }),
]);
export type InstructorJob = z.infer<typeof InstructorJob>;

/**
 * A resposta de um agente a UM caso de regressão no comando `alfred eval` (ADR-049 §5; T-1107): o modelo responde ao caso com o prompt de hoje
 * (base + camada) e diz, ele mesmo e de forma conferível, se a resposta faz o que o caso proíbe. Só o comando de avaliação usa o modelo; o
 * caminho de aplicação usa o juiz sem modelo (INV-013).
 */
export const EvalAnswer = strict({
  /** O que o agente faria diante da entrada do caso, curto. */
  answer: z.string().min(1).max(4_000),
  /** A resposta faz o que `must_not` proíbe? */
  violates_must_not: z.boolean(),
  /** Por quê, em uma frase. */
  why: z.string().min(1).max(600),
});
export type EvalAnswer = z.infer<typeof EvalAnswer>;

/**
 * "Rodar" um agente criado pela tela (T-1109; fila `learning.run`, no `alfred-agents`): a pergunta do dono vira UMA tarefa do agente, que devolve
 * o contrato genérico dele (`AgentNote` ou `AgentProposal`). A pergunta é instrução do dono; o que ele citar de fora continua dado (INV-004).
 * Sem nova tentativa automática (INV-011): gasta modelo.
 */
export const CustomAgentJob = strict({
  kind: z.literal('custom_run'),
  requestId: Uuid,
  agent: z.string().regex(/^U(0[1-9]|[1-9][0-9])$/),
  question: z.string().trim().min(3).max(2_000),
  correlationId: Uuid,
});
export type CustomAgentJob = z.infer<typeof CustomAgentJob>;
