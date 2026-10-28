/**
 * O texto do dono na queixa ("Reportar falha") e no pedido de mudança (M11; ADR-049 §1; INV-004). O que o DONO escreve é instrução dele para
 * o agente; o que ele CITA de fora (a frase de um fornecedor, de um cliente, de uma página) continua dado. Aqui o texto é separado nas duas
 * coisas: as citações (entre aspas ou em linha que começa com `>`) saem do texto e viram `[citação N]`; quem monta a entrada do agente põe a
 * instrução fora de `untrusted` e as citações dentro. Determinístico, sem modelo (G-83).
 */

export interface OwnerText {
  /** O texto do dono com cada citação trocada por `[citação N]`. */
  instruction: string;
  /** As citações, na ordem (N = posição + 1). */
  quotes: string[];
}

/** Aspas retas, curvas e angulares; aspas simples ficam de fora (o apóstrofo do inglês as confundiria). */
const QUOTED = /"([^"\n]{1,600})"|“([^”\n]{1,600})”|«([^»\n]{1,600})»/g;
const QUOTE_LINE = /^[ \t]*>[ \t]?(.*)$/;
const MAX_QUOTES = 10;

export function splitOwnerText(text: string): OwnerText {
  const quotes: string[] = [];
  const mark = (quoted: string): string => {
    if (quotes.length >= MAX_QUOTES) return '[citação omitida]';
    quotes.push(quoted.trim());
    return `[citação ${quotes.length}]`;
  };
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const quoteLine = QUOTE_LINE.exec(line);
    if (quoteLine) {
      const body = (quoteLine[1] ?? '').trim();
      if (body) kept.push(mark(body));
      continue;
    }
    kept.push(
      line.replace(QUOTED, (_all, a?: string, b?: string, c?: string) => mark(a ?? b ?? c ?? '')),
    );
  }
  return { instruction: kept.join('\n').trim(), quotes };
}
