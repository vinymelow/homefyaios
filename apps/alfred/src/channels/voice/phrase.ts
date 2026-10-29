/**
 * A frase da confirmação por voz (ADR-040 ponto 4; RECONCILIATION G-86; INV-026). A segunda fase do `decide` só vale se o Jarvis do
 * dono relatar ter OUVIDO esta frase. Quem a confere não é o modelo: é esta função pura, sobre a fala final do usuário que o
 * navegador autenticado do dono envia.
 *
 * A conferência é de IGUALDADE, não de "contém": depois de tirar o ruído que não muda o sentido (cortesias nas pontas, "o cartão"
 * no meio) e de ler o número por extenso ("duzentos e catorze" → 214), a fala tem de ser exatamente `confirmo 214`. Assim "não
 * confirmo 214", "confirmo 214 e 215" e "confirmo 21" nunca casam. Errar para o lado do "não ouvi" só custa repetir a frase; errar
 * para o outro lado seria aprovar o que o dono não aprovou.
 */

export type VoiceDecision = 'approve' | 'reject' | 'defer';

const VERB: Record<VoiceDecision, string> = {
  approve: 'confirmo',
  reject: 'rejeito',
  defer: 'adio',
};

/** A frase que o dono precisa dizer, como o modelo a fala: `confirmo 214`. */
export const confirmationPhrase = (decision: VoiceDecision, code: number): string =>
  `${VERB[decision]} ${code}`;

/** A frase do `undo_last` (M12; ADR-054 ponto 4): `desfaço 537`, com um número de três dígitos que não é código de cartão. */
export const undoPhrase = (code: number): string => `desfaco ${code}`;

// --- Números por extenso (pt-BR), de 0 a 999 999 --------------------------------------------------------------------------

const UNITS: Readonly<Record<string, number>> = {
  zero: 0,
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
};
const TEENS: Readonly<Record<string, number>> = {
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  catorze: 14,
  quatorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezasseis: 16,
  dezessete: 17,
  dezassete: 17,
  dezoito: 18,
  dezenove: 19,
  dezanove: 19,
};
const TENS: Readonly<Record<string, number>> = {
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
};
const HUNDREDS: Readonly<Record<string, number>> = {
  cem: 100,
  cento: 100,
  duzentos: 200,
  duzentas: 200,
  trezentos: 300,
  trezentas: 300,
  quatrocentos: 400,
  quatrocentas: 400,
  quinhentos: 500,
  quinhentas: 500,
  seiscentos: 600,
  seiscentas: 600,
  setecentos: 700,
  setecentas: 700,
  oitocentos: 800,
  oitocentas: 800,
  novecentos: 900,
  novecentas: 900,
};

const has = (table: Readonly<Record<string, number>>, token: string | undefined): token is string =>
  token !== undefined && Object.hasOwn(table, token);
const lowWord = (token: string | undefined): boolean =>
  has(UNITS, token) || has(TEENS, token) || has(TENS, token);

interface Parsed {
  value: number;
  next: number;
}

/** Um grupo de 0 a 999: `[centenas] [e] (dezena e unidade | adolescente | unidade)`. */
function parseGroup(tokens: readonly string[], from: number): Parsed | null {
  let value = 0;
  let i = from;
  let any = false;
  const hundreds = tokens[i];
  if (has(HUNDREDS, hundreds)) {
    value += HUNDREDS[hundreds] as number;
    i += 1;
    any = true;
    if (tokens[i] === 'e' && lowWord(tokens[i + 1])) i += 1;
    else return { value, next: i };
  }
  const word = tokens[i];
  if (has(TEENS, word)) {
    return { value: value + (TEENS[word] as number), next: i + 1 };
  }
  if (has(TENS, word)) {
    value += TENS[word] as number;
    i += 1;
    const unit = tokens[i + 1];
    if (tokens[i] === 'e' && has(UNITS, unit) && UNITS[unit] !== 0) {
      value += UNITS[unit] as number;
      i += 2;
    }
    return { value, next: i };
  }
  if (has(UNITS, word)) {
    return { value: value + (UNITS[word] as number), next: i + 1 };
  }
  return any ? { value, next: i } : null;
}

/** Um número: `[grupo] mil [e] [grupo]` ou só o grupo. */
function parseNumber(tokens: readonly string[], from: number): Parsed | null {
  const head = parseGroup(tokens, from);
  const milAt = head ? head.next : from;
  if (tokens[milAt] === 'mil') {
    let total = (head ? head.value : 1) * 1000;
    let i = milAt + 1;
    const afterE = tokens[i] === 'e' ? i + 1 : i;
    const rest = parseGroup(tokens, afterE);
    if (rest) {
      total += rest.value;
      i = rest.next;
    }
    return { value: total, next: i };
  }
  return head;
}

/** Cortesias que não mudam o sentido quando estão nas pontas da fala. */
const EDGE_FILLERS = new Set([
  'sim',
  'isso',
  'ok',
  'okay',
  'pode',
  'claro',
  'certo',
  'entao',
  'por',
  'favor',
  'obrigado',
  'obrigada',
  'jarvis',
  'alfred',
  'bom',
  'bem',
]);
/** Palavras que só apontam para o cartão ("confirmo o cartão 214"); a negação NÃO está aqui. */
const NOISE = new Set(['o', 'a', 'cartao', 'numero', 'codigo', 'decisao']);

/** Minúsculas, sem acento nem pontuação, com os números por extenso trocados por dígitos. */
export function normalizeSpeech(text: string): string {
  const tokens = text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((token) => token !== '');

  const converted: string[] = [];
  for (let i = 0; i < tokens.length;) {
    const number = parseNumber(tokens, i);
    if (number !== null && number.next > i) {
      converted.push(String(number.value));
      i = number.next;
    } else {
      converted.push(tokens[i] as string);
      i += 1;
    }
  }

  // Dígito a dígito ("2 1 4" ou "dois um quatro") é o número 214.
  const merged: string[] = [];
  let digits = '';
  const flush = (): void => {
    if (digits !== '') merged.push(digits);
    digits = '';
  };
  for (const token of converted) {
    if (/^[0-9]$/.test(token)) digits += token;
    else {
      flush();
      merged.push(token);
    }
  }
  flush();
  return merged.join(' ');
}

/**
 * `utterance` é a frase de `expected` (`confirmo 214`)? Igualdade depois de normalizar, das cortesias nas pontas e do ruído no
 * meio. A fala que tem qualquer coisa a mais ("não", "e 215", outro número) não casa.
 */
export function matchesPhrase(utterance: string, expected: string): boolean {
  const tokens = normalizeSpeech(utterance).split(' ');
  let start = 0;
  let end = tokens.length;
  while (start < end && EDGE_FILLERS.has(tokens[start] as string)) start += 1;
  while (end > start && EDGE_FILLERS.has(tokens[end - 1] as string)) end -= 1;
  const core = tokens.slice(start, end).filter((token) => !NOISE.has(token));
  return core.length > 0 && core.join(' ') === normalizeSpeech(expected);
}
