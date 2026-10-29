/**
 * O que dizer ao dono quando um agente PARA o fluxo com um desfecho que não é "siga": a decisão do A1 (`REJECT`, `ASK_OWNER`,
 * `KIT_ONLY`), o status do A3 (`THIN_FACTS`) e o veredicto do A5 (`BLOCK`, e `REWORK` quando o limite de rodadas acaba). O texto
 * sai da própria saída do agente, sem modelo: as bandeiras vermelhas, as perguntas abertas, o piso de preço, os fatos que faltam,
 * os problemas que o Auditor achou. Função pura (vai para `workflow_steps.outcome.message` e dali para o cartão do Jarvis).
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
    if (label === 'NEEDS_DATA') {
      const missing = asList(out.missing_data)
        .map(asRecord)
        .map((m) => `${asText(m.field)}${asText(m.reason) ? ` (${asText(m.reason)})` : ''}`)
        .filter((text) => text !== '');
      return clip(
        missing.length > 0
          ? `Falta: ${missing.join('; ')}.`
          : 'Falta um dado que só você dá para o analista decidir.',
      );
    }
  }
  if (agent === 'A5' && (label === 'BLOCK' || label === 'REWORK')) {
    // Onde está o problema, a frase e o conserto: sem isso o dono lê "o Auditor vetou" sem saber o quê nem como resolver. Os
    // três primeiros (o mais grave vem primeiro, `auditPage` os ordena).
    const issues = asList(out.issues).map(asRecord);
    const lines = issues.slice(0, 3).map((issue) => {
      const quote = asText(issue.quote);
      const fix = asText(issue.fix);
      return `${asText(issue.location)}${quote ? ` "${quote}"` : ''} (${asText(issue.rule_id)})${fix ? `: ${fix}` : ''}`;
    });
    const more = issues.length > 3 ? ` (e mais ${issues.length - 3})` : '';
    return clip(lines.length > 0 ? `Problemas: ${lines.join(' · ')}${more}` : '');
  }
  if (agent === 'A3' && label === 'THIN_FACTS') {
    const needed = asList(out.facts_needed).map(asText).filter(Boolean);
    return clip(needed.length > 0 ? `Fatos que faltam: ${needed.join('; ')}.` : '');
  }
  return '';
}

/**
 * O que falta para seguir, item a item, para o cartão do resultado terminal (M12; ADR-054 ponto 6): as perguntas abertas do A1, os dados que só
 * o dono dá e os fatos que faltam ao A3. Texto de agente: só texto, cortado (INV-004). Vazio quando a saída não lista nada.
 */
export function outcomeMissing({ agent, label, output }: OutcomeInput): string[] {
  const out = asRecord(output);
  const items: string[] = [];
  if (agent === 'A1') {
    if (label === 'NEEDS_DATA' || label === 'ASK_OWNER') {
      for (const m of asList(out.missing_data).map(asRecord)) {
        const field = asText(m.field);
        if (field) items.push(`${field}${asText(m.reason) ? `: ${asText(m.reason)}` : ''}`);
      }
      for (const q of asList(out.open_questions).map(asText)) if (q) items.push(q);
    }
    if (label === 'KIT_ONLY') {
      const floor = out.price_floor_cents;
      items.push(
        typeof floor === 'number'
          ? `Um kit com outro produto (piso de preço ${usd(floor)})`
          : 'Um kit com outro produto',
      );
    }
  }
  if (agent === 'A3' && label === 'THIN_FACTS') {
    for (const f of asList(out.facts_needed).map(asText)) if (f) items.push(f);
  }
  return items.slice(0, 20).map((item) => (item.length > 300 ? `${item.slice(0, 299)}…` : item));
}
