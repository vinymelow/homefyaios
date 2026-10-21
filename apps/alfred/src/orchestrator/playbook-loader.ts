/**
 * Carregador de playbooks (T-201, IMPLEMENTATION.md §7.1). Lê `knowledge/playbooks/*.yaml`, valida a forma (zod), valida o
 * CONJUNTO (passos e agentes que existem, ordem, ciclos, ramos) e calcula o hash do conteúdo. Playbook inválido impede o
 * boot, com a lista completa dos problemas: um fluxo de produção com defeito não pode sobrar para ser descoberto no meio de
 * uma execução. O hash é gravado em cada execução, então mudar o arquivo nunca altera uma execução em andamento.
 *
 * Como o fluxo anda (o que `validatePlaybook` garante e `resolve.ts` executa):
 *  - a ordem declarada dos passos é o fluxo padrão: terminado um passo, vem o seguinte;
 *  - o passo `terminal` nunca é alcançado "por cair nele": só por um ramo do Auditor ou por uma parada (falha, veto, teto);
 *  - quando o último passo que não é terminal conclui, a execução está pronta (`done`);
 *  - `goto` só volta (ou fica) e sempre com `max`; um ciclo sem limite é recusado no carregamento.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT_OUTPUTS } from '@homefy/contracts/agents';
import { FUTURE_STEP_KINDS, Playbook, type PlaybookStep } from '@homefy/contracts/playbook';
import { isProposalAction, PROPOSAL_ACTION_TYPES } from '@homefy/contracts/proposals';
import { centsToMicroUsd, parseUsd } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { parse } from 'yaml';
import type { z } from 'zod';
import { knowledgePath } from '../lib/resources';

/** Eventos que o orquestrador sabe transformar em início de execução: o envio do produto (M2) e o pedido de criativos (M5). */
export const SUPPORTED_TRIGGERS: readonly string[] = [
  'product.submitted',
  'creatives.requested',
  'ads.plan.requested',
];

export class PlaybookLoadError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`playbook inválido:\n  - ${problems.join('\n  - ')}`);
    this.name = 'PlaybookLoadError';
    this.problems = problems;
  }
}

export interface LoadedPlaybook {
  definition: Playbook;
  /** SHA-256 do conteúdo do arquivo (quebras de linha normalizadas). */
  hash: string;
  /** O teto de IA do fluxo inteiro, em micro-dólares (INV-010). */
  maxCostMicros: number;
  /** Posição de cada passo na lista: a ordem declarada é o fluxo padrão. */
  index: ReadonlyMap<string, number>;
}

type StepOf<K extends PlaybookStep['kind']> = Extract<PlaybookStep, { kind: K }>;
export type AgentPlaybookStep = StepOf<'agent'>;
export type ProposalPlaybookStep = StepOf<'proposal'>;
export type EnginePlaybookStep = StepOf<'engine'>;
export type TerminalPlaybookStep = StepOf<'terminal'>;
/** Os passos que trabalham (os que não são terminal). */
export type WorkPlaybookStep = AgentPlaybookStep | ProposalPlaybookStep | EnginePlaybookStep;

/** O terminal para onde vão as paradas (falha sem retentativa, veto, teto de custo): o primeiro com estágio BLOCKED. */
export const blockingTerminal = (pb: Playbook): TerminalPlaybookStep | undefined =>
  pb.steps.find((s): s is TerminalPlaybookStep => s.kind === 'terminal' && s.stage === 'BLOCKED');

/** O passo que vem depois de `key` na ordem declarada, se for um passo que trabalha (nunca um terminal). */
export function nextInOrder(pb: Playbook, key: string): WorkPlaybookStep | undefined {
  const at = pb.steps.findIndex((s) => s.key === key);
  const next = at < 0 ? undefined : pb.steps[at + 1];
  return next && next.kind !== 'terminal' ? next : undefined;
}

const needsOf = (s: PlaybookStep): readonly string[] => (s.kind === 'terminal' ? [] : s.needs);

/** Verificações que dependem do CONJUNTO de passos. Devolve todos os problemas, não só o primeiro. */
export function validatePlaybook(pb: Playbook): string[] {
  const problems: string[] = [];
  const where = (key: string): string => `${pb.id}/${key}`;
  const index = new Map<string, number>();
  pb.steps.forEach((s, i) => {
    if (index.has(s.key)) problems.push(`${where(s.key)}: chave de passo repetida`);
    index.set(s.key, i);
  });

  if (!SUPPORTED_TRIGGERS.includes(pb.trigger.event)) {
    problems.push(
      `${pb.id}: o gatilho ${pb.trigger.event} ainda não é suportado (suportados: ${SUPPORTED_TRIGGERS.join(', ')})`,
    );
  }
  if (!blockingTerminal(pb)) {
    problems.push(
      `${pb.id}: falta um passo terminal com estágio BLOCKED (é para onde vão as falhas, os vetos e o teto de custo)`,
    );
  }
  if (pb.steps[0]?.kind === 'terminal') {
    problems.push(`${pb.id}: o primeiro passo não pode ser terminal`);
  }

  // Arestas do fluxo SEM limite (andar para o passo seguinte, ramo simples, `then`). Um ciclo só por elas nunca termina.
  const unbounded = new Map<string, Set<string>>(pb.steps.map((s) => [s.key, new Set<string>()]));
  const addEdge = (from: string, to: string): void => {
    unbounded.get(from)?.add(to);
  };
  // Todas as arestas, com limite ou não: servem à alcançabilidade.
  const all = new Map<string, Set<string>>(pb.steps.map((s) => [s.key, new Set<string>()]));
  const addAnyEdge = (from: string, to: string): void => {
    all.get(from)?.add(to);
  };

  pb.steps.forEach((s, i) => {
    for (const need of needsOf(s)) {
      const at = index.get(need);
      if (at === undefined)
        problems.push(`${where(s.key)}: needs cita o passo "${need}", que não existe`);
      else if (at >= i)
        problems.push(
          `${where(s.key)}: needs cita "${need}", que não vem antes (a ordem declarada é a do fluxo)`,
        );
    }
    if (s.kind === 'terminal') return;

    if (s.kind === 'proposal' && !isProposalAction(s.action)) {
      problems.push(
        `${where(s.key)}: a ação ${s.action} ainda não tem contrato de proposta (com contrato: ${PROPOSAL_ACTION_TYPES.join(', ')})`,
      );
    }

    if (s.kind === 'agent') {
      const registered = Object.hasOwn(AGENT_OUTPUTS, s.agent)
        ? AGENT_OUTPUTS[s.agent as keyof typeof AGENT_OUTPUTS]
        : undefined;
      if (!registered) {
        problems.push(`${where(s.key)}: o agente ${s.agent} ainda não tem definição neste marco`);
      } else if ((s.output ?? null) !== registered.artifact) {
        problems.push(
          `${where(s.key)}: ${s.agent} produz ${registered.artifact ?? 'nenhum artefato'}, mas o passo declara output ${s.output ?? 'nenhum'}`,
        );
      }
      // Quem devolve um rótulo de desfecho (decisão do A1, status do A3, veredicto do A5) é obrigado a dizer o que fazer em
      // TODOS eles: um desfecho sem destino seria um passo em falso (o padrão seguro é parar, INV-011).
      const labels: readonly string[] = registered?.labels ?? [];
      if (s.branches && labels.length === 0) {
        problems.push(
          `${where(s.key)}: ${s.agent} não devolve um desfecho para ramificar; tire os ramos`,
        );
      }
      for (const label of Object.keys(s.branches ?? {})) {
        if (labels.length > 0 && !labels.includes(label)) {
          problems.push(
            `${where(s.key)}: ${s.agent} não devolve "${label}" (devolve: ${labels.join(', ')})`,
          );
        }
      }
      if (labels.length > 0 && !s.branches) {
        problems.push(
          `${where(s.key)}: o passo de ${s.agent} precisa dizer o que fazer em ${labels.join(', ')}`,
        );
      }
    }

    const branches = s.kind === 'agent' ? s.branches : undefined;
    if (branches) {
      const agentLabels: readonly string[] =
        s.kind === 'agent' && Object.hasOwn(AGENT_OUTPUTS, s.agent)
          ? AGENT_OUTPUTS[s.agent as keyof typeof AGENT_OUTPUTS].labels
          : [];
      for (const verdict of agentLabels) {
        const branch = branches[verdict as keyof typeof branches];
        if (branch === undefined) {
          problems.push(`${where(s.key)}: falta o ramo ${verdict}`);
          continue;
        }
        const target = typeof branch === 'string' ? branch : branch.goto;
        const targetAt = index.get(target);
        if (targetAt === undefined) {
          problems.push(`${where(s.key)}: o ramo ${verdict} vai para "${target}", que não existe`);
          continue;
        }
        addAnyEdge(s.key, target);
        if (typeof branch === 'string') {
          addEdge(s.key, target);
        } else {
          if (targetAt > i)
            problems.push(
              `${where(s.key)}: goto só volta (ou fica) no mesmo passo; "${target}" vem depois`,
            );
          if (!index.has(branch.then)) {
            problems.push(
              `${where(s.key)}: o ramo ${verdict} termina em "${branch.then}", que não existe`,
            );
          } else {
            addEdge(s.key, branch.then);
            addAnyEdge(s.key, branch.then);
          }
        }
        // Ir para a frente pulando passos só vale se o destino não depender do que foi pulado.
        const targetStep = pb.steps[targetAt];
        if (targetStep && targetAt > i) {
          for (const need of needsOf(targetStep)) {
            if ((index.get(need) ?? -1) > i)
              problems.push(
                `${where(s.key)}: o ramo ${verdict} pula para "${target}", que depende de "${need}", ainda não executado`,
              );
          }
        }
      }
    } else {
      // Sem ramos, anda para o seguinte (se for um passo que trabalha: terminal não se alcança por queda).
      const next = nextInOrder(pb, s.key);
      if (next) {
        addEdge(s.key, next.key);
        addAnyEdge(s.key, next.key);
      }
    }
  });

  // Ciclo sem limite: DFS com cores.
  const color = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (key: string): void => {
    color.set(key, 1);
    stack.push(key);
    for (const next of unbounded.get(key) as Set<string>) {
      if (color.get(next) === 1) {
        problems.push(
          `${pb.id}: ciclo sem limite (${[...stack.slice(stack.indexOf(next)), next].join(' → ')}); use goto com max`,
        );
      } else if (!color.has(next)) visit(next);
    }
    stack.pop();
    color.set(key, 2);
  };
  for (const s of pb.steps) if (!color.has(s.key)) visit(s.key);

  // Alcançabilidade: todo passo precisa ser alcançado do primeiro (pelo fluxo padrão, por ramo, goto ou then).
  const reach = new Set<string>();
  const walk = (key: string): void => {
    if (reach.has(key)) return;
    reach.add(key);
    for (const next of all.get(key) as Set<string>) walk(next);
  };
  walk((pb.steps[0] as PlaybookStep).key); // o zod garante ao menos um passo
  const blocking = blockingTerminal(pb);
  for (const s of pb.steps) {
    // O terminal de BLOCKED é alcançado pelas paradas, mesmo que nenhum ramo o cite.
    if (!reach.has(s.key) && s !== blocking)
      problems.push(`${where(s.key)}: nenhum caminho chega a este passo`);
  }

  return [...new Set(problems)];
}

/** O texto sem diferença de quebra de linha: o mesmo arquivo dá o mesmo hash no Windows e no Linux. */
export const hashPlaybookText = (text: string): string =>
  createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

/** Uma alternativa de união que falhou diz pouco ("Invalid input"): mostra o que cada alternativa reclamou. */
function describeIssue(issue: z.core.$ZodIssue, label: string): string {
  const path = issue.path.join('.') || '(raiz)';
  if (issue.code === 'invalid_union' && issue.errors.length > 0) {
    const nested = issue.errors
      .map((group) => group.map((i) => `${i.path.join('.') || 'valor'}: ${i.message}`).join(', '))
      .join(' | ');
    return `${label}: ${path}: nenhuma alternativa serve (${nested})`;
  }
  return `${label}: ${path}: ${issue.message}`;
}

export function compilePlaybook(text: string, label: string): LoadedPlaybook {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new PlaybookLoadError([
      `${label}: YAML inválido (${(error as Error).message.split('\n')[0]})`,
    ]);
  }
  const rawSteps = (raw as { steps?: unknown } | null)?.steps;
  if (Array.isArray(rawSteps)) {
    const future = rawSteps.filter(
      (s): s is { key?: unknown; kind: string } =>
        typeof s === 'object' &&
        s !== null &&
        FUTURE_STEP_KINDS.includes((s as { kind: never }).kind),
    );
    if (future.length > 0) {
      throw new PlaybookLoadError(
        future.map(
          (s) =>
            `${label}: o tipo de passo "${s.kind}" (${String(s.key ?? '?')}) chega com um marco seguinte; o orquestrador executa agent, proposal, engine e terminal`,
        ),
      );
    }
  }
  const parsed = Playbook.safeParse(raw);
  if (!parsed.success) {
    throw new PlaybookLoadError(parsed.error.issues.map((i) => describeIssue(i, label)));
  }
  const problems = validatePlaybook(parsed.data);
  if (problems.length > 0) throw new PlaybookLoadError(problems);
  let maxCostMicros: number;
  try {
    maxCostMicros = centsToMicroUsd(parseUsd(String(parsed.data.max_cost_usd)));
  } catch {
    throw new PlaybookLoadError([
      `${label}: max_cost_usd (${parsed.data.max_cost_usd}) precisa ter no máximo duas casas decimais`,
    ]);
  }
  return build(parsed.data, hashPlaybookText(text), maxCostMicros);
}

function build(definition: Playbook, hash: string, maxCostMicros: number): LoadedPlaybook {
  return {
    definition,
    hash,
    maxCostMicros,
    index: new Map(definition.steps.map((s, i) => [s.key, i])),
  };
}

export class PlaybookRegistry {
  readonly #items: readonly LoadedPlaybook[];

  constructor(items: readonly LoadedPlaybook[]) {
    const ids = new Set<string>();
    const triggers = new Set<string>();
    for (const item of items) {
      if (ids.has(item.definition.id))
        throw new PlaybookLoadError([`o id ${item.definition.id} aparece em mais de um arquivo`]);
      ids.add(item.definition.id);
      if (triggers.has(item.definition.trigger.event)) {
        throw new PlaybookLoadError([
          `o gatilho ${item.definition.trigger.event} aparece em mais de um playbook (um evento inicia uma execução só)`,
        ]);
      }
      triggers.add(item.definition.trigger.event);
    }
    this.#items = items;
  }

  all(): readonly LoadedPlaybook[] {
    return this.#items;
  }

  /** O playbook em vigor para um gatilho (o do arquivo atual). */
  forTrigger(event: string): LoadedPlaybook | undefined {
    return this.#items.find((p) => p.definition.trigger.event === event);
  }

  /** A versão exata de uma execução em andamento: a do arquivo atual, se o hash bate, ou a guardada no banco. */
  async resolve(db: Queryable, id: string, hash: string): Promise<LoadedPlaybook> {
    const current = this.#items.find((p) => p.definition.id === id && p.hash === hash);
    if (current) return current;
    const { rows } = await db.query<{ definition: unknown }>(
      'SELECT definition FROM playbook_versions WHERE playbook_id = $1 AND hash = $2',
      [id, hash],
    );
    const stored = rows[0];
    if (!stored)
      throw new Error(`a versão ${hash.slice(0, 12)} do playbook ${id} não está registrada`);
    const definition = Playbook.parse(stored.definition);
    return build(definition, hash, centsToMicroUsd(parseUsd(String(definition.max_cost_usd))));
  }

  /** Registra cada versão carregada (idempotente): é o que permite uma execução antiga seguir com o playbook dela. */
  async register(db: Queryable): Promise<void> {
    for (const item of this.#items) {
      await db.query(
        `INSERT INTO playbook_versions (playbook_id, hash, version, definition)
         VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (playbook_id, hash) DO NOTHING`,
        [item.definition.id, item.hash, item.definition.version, JSON.stringify(item.definition)],
      );
    }
  }
}

export function loadPlaybooks(dir: string = knowledgePath('playbooks')): PlaybookRegistry {
  const files = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort();
  if (files.length === 0) throw new PlaybookLoadError([`nenhum playbook em ${dir}`]);
  const problems: string[] = [];
  const loaded: LoadedPlaybook[] = [];
  for (const file of files) {
    try {
      loaded.push(compilePlaybook(readFileSync(join(dir, file), 'utf8'), file));
    } catch (error) {
      if (error instanceof PlaybookLoadError) problems.push(...error.problems);
      else throw error;
    }
  }
  if (problems.length > 0) throw new PlaybookLoadError(problems);
  return new PlaybookRegistry(loaded);
}
