/**
 * O roteiro do modo falso do Instrutor, A10 (INV-013): chama as MESMAS ferramentas (`get_learning_case`, `get_agent_files`) e devolve um
 * `InstructorOutput` determinístico. A lição é o que o dono disse, como uma linha acrescentada ao fim do arquivo do agente-alvo, no escopo mais
 * estreito que o caso permite (o produto, senão o agente), com o caso de teste; o pedido de mudança vira uma edição do mesmo jeito. Quem decide
 * se o texto mexe em política, teto, ferramenta, modelo ou credencial é o validador do runtime, como com o modelo de verdade: o roteiro não
 * filtra nada, para o caminho do `BuildRequest` ser provado de ponta a ponta.
 */
import type { InstructorOutput } from '@homefy/contracts/agents';
import { call, clip, type FakeScript, type Json } from './common';

/** Uma linha só (a camada recusa linha que comece como frontmatter; o prefixo garante que nenhuma comece). */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const a10: FakeScript = async (ctx) => {
  const learning: Json = await call(ctx, 'get_learning_case');
  const files: Json = await call(ctx, 'get_agent_files');
  if (!learning?.ok || !files?.ok) throw new Error('o caso de aprendizado não veio');

  const agentFile: string | undefined = (files.files as Json[]).find(
    (f) => f.kind === 'agent',
  )?.path;
  if (!agentFile) throw new Error('o agente-alvo não tem arquivo');

  const said = oneLine(
    learning.adjust
      ? `${learning.owner_instruction} ${learning.adjust.owner_instruction}`
      : learning.owner_instruction,
  );

  if (learning.mode === 'change_request') {
    const output: InstructorOutput = {
      outcome: 'revision',
      revision: {
        agent: learning.agent,
        kind: 'edit',
        scope: 'agent',
        scope_ref: null,
        rule: null,
        changes: [
          { path: agentFile, before: '', after: clip(`- Owner change request: ${said}`, 1_000) },
        ],
        test_case: null,
        new_agent: null,
        feedback_id: null,
        owner_summary: clip(`Mudar o ${learning.agent}: ${said}`, 400),
      },
      build_request: null,
    };
    return output;
  }

  const product = learning.product as { id: string } | null;
  const rejected = learning.rejected_version as { kind: string; id: string } | null;
  const output: InstructorOutput = {
    outcome: 'revision',
    revision: {
      agent: learning.agent,
      kind: 'lesson',
      scope: product ? 'product' : 'agent',
      scope_ref: product ? product.id : null,
      rule: clip(said, 300),
      changes: [{ path: agentFile, before: '', after: clip(`- Owner lesson: ${said}`, 1_000) }],
      test_case: {
        input: clip(
          `The same task that produced ${rejected ? `${rejected.kind} ${rejected.id}` : 'the reported delivery'}`,
          2_000,
        ),
        must_not: clip(`Repeat what the owner reported: ${said}`, 600),
        expected: clip(`Follows the owner lesson: ${said}`, 600),
      },
      new_agent: null,
      feedback_id: learning.feedback_id,
      owner_summary: clip(
        `Aprender: ${said}. Vale para ${product ? 'este produto' : `todo o ${learning.agent}`}.`,
        400,
      ),
    },
    build_request: null,
  };
  return output;
};
