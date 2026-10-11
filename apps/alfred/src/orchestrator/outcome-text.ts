/**
 * O que dizer ao dono quando um agente PARA o fluxo com um desfecho que não é "siga": a decisão do A1 (`REJECT`, `ASK_OWNER`,
 * `KIT_ONLY`) e o status do A3 (`THIN_FACTS`). O texto sai da própria saída do agente, sem modelo: as bandeiras vermelhas, as
 * perguntas abertas, o piso de preço, os fatos que faltam. Função pura (vai para `workflow_steps.outcome.message` e dali para o
 * cartão do Jarvis).
 */
export interface OutcomeInput {
  agent: string;
  label: string;
  output: unknown;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const MAX = 600;
const clip = (text: string): string => (text.length > MAX ? `${text.slice(0, MAX - 1)}…` : text);

/** Centavos inteiros em "US$ 28,90", sem ponto flutuante (INV-010). */
export const usd = (cents: number): string =>
  `US$ ${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;

export function describeOutcome({ agent, label, output }: OutcomeInput): string {
  const out = asRecord(output);
  if (agent === 'A1') {
    if (label === 'REJECT') {
      const red = asList(out.compliance_flags)
        .map(asRecord)
        .filter((f) => f.severity === 'red')
        .map((f) => `${asText(f.flag)}: ${asText(f.evidence)}`);
      const nota = typeof out.total === 'number' ? ` Nota ${out.total}/100.` : '';
      return clip(
        red.length > 0
          ? `Bandeiras vermelhas: ${red.join('; ')}.${nota}`
          : `Nota abaixo do mínimo.${nota}`,
      );
    }
    if (label === 'ASK_OWNER') {
      const questions = asList(out.open_questions).map(asText).filter(Boolean);
      return clip(
        questions.length > 0
          ? `Perguntas: ${questions.map((q, i) => `${i + 1}) ${q}`).join(' ')}`
          : 'O analista pede a sua decisão.',
      );
    }
    if (label === 'KIT_ONLY') {
      const floor = out.price_floor_cents;
      return typeof floor === 'number'
        ? `Piso de preço: ${usd(floor)}. Defina o kit com outro produto antes de seguir.`
        : 'Defina o kit com outro produto antes de seguir.';
    }
  }
  if (agent === 'A3' && label === 'THIN_FACTS') {
    const needed = asList(out.facts_needed).map(asText).filter(Boolean);
    return clip(needed.length > 0 ? `Fatos que faltam: ${needed.join('; ')}.` : '');
  }
  return '';
}
