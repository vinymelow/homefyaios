/**
 * Peças comuns dos roteiros do modo falso (INV-013). Cada roteiro faz o que o agente de verdade faria: chama as ferramentas de
 * leitura e escreve a saída do contrato dele. A diferença é que o roteiro é código determinístico, então a saída é a mesma
 * para a mesma entrada. Sem modelo, sem rede, sem custo; o que se prova é o PIPELINE, não a inteligência.
 */
import type { OutputAgentId } from '@homefy/contracts/agents';
import type { Toolbox } from '../runner';
import type { TaskInput } from '../task-input';

// O retorno das ferramentas é JSON livre; cada roteiro lê só os campos que conhece.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

export interface ScriptContext {
  agent: OutputAgentId;
  input: TaskInput;
  toolbox: Toolbox;
  now: Date;
  /** Diretivas do modo falso ativas para este agente nesta tentativa (`fake:rework`, `fake:block`...). */
  directives: ReadonlySet<string>;
  /** O "WebSearch" do modo falso: as páginas de concorrentes que um tema de busca encontra. */
  competitorsFor(category: string): readonly string[];
}

export type FakeScript = (ctx: ScriptContext) => Promise<unknown>;

export const call = (
  ctx: ScriptContext,
  tool: string,
  args: Record<string, unknown> = {},
): Promise<Json> => ctx.toolbox.call(tool, args);

/** O conteúdo de dentro do envelope `untrusted` de uma resposta de ferramenta. */
export const contentOf = (response: Json): Json => response?.untrusted?.content;

export const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** As primeiras `n` palavras. */
export const firstWords = (text: string, n: number): string =>
  text.trim().split(/\s+/).slice(0, n).join(' ');

/** "$3.30", "3.30" ou "3" → centavos inteiros, sem ponto flutuante (INV-010). */
export function parseCents(text: string): number | null {
  const m = /\$?\s*(\d{1,6})(?:\.(\d{1,2}))?/.exec(text.replace(/,/g, ''));
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** O menor preço com o final dado (`.90`) que não fica abaixo de `cents`. */
export function roundUpToEnding(cents: number, ending = 90): number {
  const base = Math.floor(cents / 100) * 100 + ending;
  return base >= cents ? base : base + 100;
}

export const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Chave de fato a partir de um rótulo: `Load capacity` → `load_capacity`. */
export const keyOf = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

export const numbersIn = (text: string): string[] => text.match(/\d+(?:\.\d+)?/g) ?? [];
