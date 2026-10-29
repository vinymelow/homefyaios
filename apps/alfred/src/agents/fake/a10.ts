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

  if (learning.mode === 'create_request') return createAgent(learning, files);

  const agentFile: string | undefined = (files.files as Json[]).find(
    (f) => f.kind === 'agent',
  )?.path;
  if (!agentFile) throw new Error('o agente-alvo não tem arquivo');

  const said = oneLine(
    learning.adjust
      ? `${learning.owner_instruction} ${learning.adjust.owner_instruction}`
      : learning.owner_instruction,
  );

  // "Desative o agente": a revisão `disable` (sem texto). Se um playbook depende dele, o validador a troca por um pedido de construção.
  if (learning.mode === 'change_request' && /\b(?:desativ\w*|disable)\b/i.test(said)) {
    const output: InstructorOutput = {
      outcome: 'revision',
      revision: {
        agent: learning.agent,
        kind: 'disable',
        scope: 'agent',
        scope_ref: null,
        rule: null,
        changes: [],
        test_case: null,
        new_agent: null,
        feedback_id: null,
        owner_summary: clip(`Desativar o ${learning.agent}. Nada se apaga; dá para reativar.`, 400),
      },
      build_request: null,
    };
    return output;
  }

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

/** As palavras que dão nome ao agente novo (sem acento, minúsculas): `agente-que-resume-as-ofertas` vira `resume-ofertas`. */
const STOP = new Set([
  'um',
  'uma',
  'o',
  'a',
  'os',
  'as',
  'de',
  'do',
  'da',
  'dos',
  'das',
  'que',
  'me',
  'para',
  'pra',
  'e',
  'em',
  'no',
  'na',
  'com',
  'agente',
  'crie',
  'criar',
  'quero',
  'novo',
  'nova',
  'por',
  'favor',
  'diga',
  'mostre',
  'cada',
  'quais',
  'qual',
]);

function slugFrom(text: string, taken: ReadonlySet<string>): string {
  const words = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .slice(0, 3);
  const base =
    (words.length > 0 ? words.join('-') : 'assistente').replace(/^[^a-z]+/, '') || 'assistente';
  const safe = /^a[0-9]+-/.test(base) ? `u-${base}` : base;
  const root = safe.slice(0, 32).replace(/-+$/, '');
  let slug = root.length >= 3 ? root : `${root}-agente`;
  for (let n = 2; taken.has(slug); n += 1) slug = `${root}-${n}`;
  return slug;
}

/** "Criar agente": o arquivo do agente novo, com o pedido do dono; o contrato é uma proposta quando ele pede uma decisão, senão uma nota. */
function createAgent(learning: Json, files: Json): InstructorOutput {
  const said = oneLine(learning.owner_instruction as string);
  const taken = new Set<string>((files.new_agent?.taken_slugs as string[] | undefined) ?? []);
  const slug = slugFrom(said, taken);
  const contract = /\b(?:propo\w*|decis\w*|decid\w*|cart[aã]o)\b/i.test(said)
    ? 'AgentProposal'
    : 'AgentNote';
  const name = clip(said.charAt(0).toUpperCase() + said.slice(1), 80);
  const body = [
    `You are "${name}", an agent the owner created in the Jarvis studio.`,
    '',
    `- Owner request: ${said}`,
    '- Read what you need with your read-only tools and answer the question in the task.',
    `- Return ${contract === 'AgentNote' ? 'an AgentNote (findings with evidence, a recommendation, data gaps)' : 'an AgentProposal (one decision for the owner; nothing is executed)'}; the owner_note is three short lines in Portuguese.`,
  ].join('\n');
  return {
    outcome: 'revision',
    revision: {
      agent: null,
      kind: 'create',
      scope: 'agent',
      scope_ref: null,
      rule: null,
      changes: [{ path: `.claude/agents/${slug}.md`, before: '', after: clip(body, 4_000) }],
      test_case: null,
      new_agent: { slug, name, output_contract: contract },
      feedback_id: null,
      owner_summary: clip(
        `Criar o agente "${name}": responde quando você pede, só lê, devolve ${contract === 'AgentNote' ? 'uma nota' : 'uma proposta'}.`,
        400,
      ),
    },
    build_request: null,
  };
}
