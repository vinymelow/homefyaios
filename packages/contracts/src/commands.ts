/**
 * A gramática dos comandos do dono (IMPLEMENTATION.md §10.4 e §13.1; ADR-039; RECONCILIATION G-80 e G-91).
 *
 * O WhatsApp e a paleta de comandos do Jarvis falam o MESMO vocabulário, então a gramática mora aqui, num módulo puro e
 * isomórfico (INV-023): sem I/O, sem relógio, sem `node:*`. O interpretador é código determinístico, nunca um modelo
 * (INV-004, G-83): o que não casa com a gramática, INTEIRO, não é comando (`null`). Isso protege o dono de si mesmo: "1 obrigado"
 * não aprova nada, e um "parar" no meio de uma frase não derruba o sistema.
 *
 * O analisador só diz O QUE foi pedido. Qual cartão uma resposta `1` quer dizer (o citado, o único aberto, ou o que o código
 * nomeia) é decisão de quem tem o banco, no `alfred-api`; a regra de valor, de prazo e de política também.
 */
import { z } from 'zod';

export const CARD_DECISIONS = ['approve', 'reject', 'defer'] as const;
export const CardDecision = z.enum(CARD_DECISIONS);
export type CardDecision = z.infer<typeof CardDecision>;

/** Código curto do cartão ("#214"): inteiro positivo, com folga para nunca estourar um inteiro seguro. */
export const CardCode = z.number().int().positive().max(999_999_999);

/** Notas do envio de produto (o mesmo teto de `ProductSubmitRequest`). */
export const COMMAND_NOTES_MAX = 2000;
/** Link do envio de produto (o mesmo teto de `ProductSubmitRequest`). */
export const COMMAND_URL_MAX = 2000;
/** A queixa do "Reportar falha" (o mesmo teto de `OwnerFeedback.text`). */
export const REPORT_TEXT_MAX = 2000;
/** Mensagem maior que isto nunca é comando (o dono não digita um livro; o que é colado é dado). */
export const COMMAND_TEXT_MAX = 20_000;

export const ParsedCommand = z.discriminatedUnion('kind', [
  /** `1`, `2`, `3` (com ou sem código) e `aprovar|rejeitar|adiar <código>`. Sem código, o alvo vem da resposta citada. */
  z.strictObject({
    kind: z.literal('decide_card'),
    decision: CardDecision,
    code: CardCode.optional(),
  }),
  /** `CARTAO 214`: reenvia o cartão (leitura), para poder decidir o que só apareceu no briefing. */
  z.strictObject({ kind: z.literal('show_card'), code: CardCode }),
  z.strictObject({ kind: z.literal('status') }),
  z.strictObject({ kind: z.literal('costs') }),
  /** `PRODUTO <link> <notas>`. O link é `http(s)`; o resto da mensagem são as notas (dado, nunca instrução). */
  z.strictObject({
    kind: z.literal('submit_product'),
    url: z.string().min(1).max(COMMAND_URL_MAX),
    notes: z.string().max(COMMAND_NOTES_MAX),
  }),
  /** `SEM ESCALA` (1), `PAUSAR ANUNCIOS` (2) e `PARAR` (3). Só sobe: baixar é no Jarvis, com passkey (INV-015). */
  z.strictObject({
    kind: z.literal('raise_killswitch'),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  }),
  /**
   * `FALHA <código> <o que está errado>` (M11; ADR-049 §1): reporta a falha da entrega por trás do cartão (a página, o brief, o plano, o vídeo).
   * O texto é do dono: vira a instrução dele para o agente que refaz; o que ele citar de fora continua dado (INV-004).
   */
  z.strictObject({
    kind: z.literal('report_failure'),
    code: CardCode,
    text: z.string().min(3).max(REPORT_TEXT_MAX),
  }),
  /** `AJUSTAR <código> <o que mudar>` (M11; ADR-049 §3): "3 Ajustar" no cartão "Aprender isto?"; o Instrutor propõe outra lição com isto. */
  z.strictObject({
    kind: z.literal('adjust_card'),
    code: CardCode,
    text: z.string().min(3).max(REPORT_TEXT_MAX),
  }),
  /** `RETOMAR`: nunca baixa o kill switch; o Alfred só diz onde isso se faz. */
  z.strictObject({ kind: z.literal('resume') }),
  z.strictObject({ kind: z.literal('help') }),
]);
export type ParsedCommand = z.infer<typeof ParsedCommand>;
export type ParsedCommandKind = ParsedCommand['kind'];

const DECISION_OF_DIGIT = { '1': 'approve', '2': 'reject', '3': 'defer' } as const;
const DECISION_OF_WORD = { APROVAR: 'approve', REJEITAR: 'reject', ADIAR: 'defer' } as const;

/**
 * Caracteres invisíveis que o WhatsApp e a colagem deixam no texto (marcas de direção, espaço de largura zero, BOM). Montados
 * por código, e não escritos no arquivo, para que ninguém os apague sem perceber (e para a regra de espaço irregular do lint).
 */
const INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2060],
  [0xfeff, 0xfeff],
];
const INVISIBLE = new RegExp(
  `[${INVISIBLE_RANGES.map(([from, to]) => `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`).join('')}]`,
  'g',
);

/** `1`, `2`, `3`, com código opcional e pontuação final opcional. */
const DIGIT_FORM = /^([123])(?: #?(\d{1,9}))?[.!]?$/;
/** `aprovar 214`: com palavra, o código é obrigatório (sem citar um cartão, "aprovar" sozinho seria ambíguo). */
const WORD_FORM = /^(APROVAR|REJEITAR|ADIAR) #?(\d{1,9})[.!]?$/;
const SHOW_FORM = /^(?:CARTAO|VER) #?(\d{1,9})[.!]?$/;
const PRODUCT_FORM = /^\s*PRODUTO\s+(\S+)([\s\S]*)$/i;
/** `FALHA 214 o preço está errado`, `REPORTAR FALHA #214 ...`: com código e texto (sem código, não se sabe qual entrega). */
const REPORT_FORM = /^\s*(?:FALHA|REPORTAR(?:\s+FALHA)?)\s+#?(\d{1,9})\s+([\s\S]+)$/i;
/** `AJUSTAR 214 mais curto`: com código e texto. */
const ADJUST_FORM = /^\s*AJUSTAR\s+#?(\d{1,9})\s+([\s\S]+)$/i;

const KEYWORDS: Readonly<Record<string, ParsedCommand>> = {
  STATUS: { kind: 'status' },
  CUSTOS: { kind: 'costs' },
  CUSTO: { kind: 'costs' },
  AJUDA: { kind: 'help' },
  COMANDOS: { kind: 'help' },
  HELP: { kind: 'help' },
  '?': { kind: 'help' },
  RETOMAR: { kind: 'resume' },
  'SEM ESCALA': { kind: 'raise_killswitch', level: 1 },
  'PAUSAR ANUNCIOS': { kind: 'raise_killswitch', level: 2 },
  'PAUSAR ANUNCIO': { kind: 'raise_killswitch', level: 2 },
  PARAR: { kind: 'raise_killswitch', level: 3 },
};

/** Maiúsculas, sem acento, espaços colapsados: "  Pausar   Anúncios " vira "PAUSAR ANUNCIOS". */
function canonical(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const codeOf = (digits: string): number | null => {
  const parsed = CardCode.safeParse(Number(digits));
  return parsed.success ? parsed.data : null;
};

/** O link de um `PRODUTO`: tira o que o WhatsApp e a pontuação grudam (`<…>`, `(…)`, vírgula final) e exige `http(s)`. */
function productUrl(token: string): string | null {
  const bare = token.replace(/^[<("'[]+/, '').replace(/[>)"'\].,;!?]+$/, '');
  if (bare.length === 0 || bare.length > COMMAND_URL_MAX || !/^https?:\/\//i.test(bare))
    return null;
  try {
    return new URL(bare).toString();
  } catch {
    return null;
  }
}

/**
 * Interpreta a mensagem do dono. Devolve o comando, ou `null` quando a mensagem INTEIRA não casa com a gramática (texto livre,
 * conversa, encaminhada colada, link inválido). Nunca lança.
 */
export function parseOwnerCommand(text: string): ParsedCommand | null {
  if (text.length > COMMAND_TEXT_MAX) return null;

  const product = PRODUCT_FORM.exec(text.replace(INVISIBLE, ''));
  if (product) {
    const url = productUrl(product[1] as string);
    if (url === null) return null;
    return {
      kind: 'submit_product',
      url,
      notes: (product[2] as string).trim().slice(0, COMMAND_NOTES_MAX),
    };
  }

  const report = REPORT_FORM.exec(text.replace(INVISIBLE, ''));
  if (report) {
    const code = codeOf(report[1] as string);
    const said = (report[2] as string).trim().slice(0, REPORT_TEXT_MAX);
    return code === null || said.length < 3 ? null : { kind: 'report_failure', code, text: said };
  }

  const adjust = ADJUST_FORM.exec(text.replace(INVISIBLE, ''));
  if (adjust) {
    const code = codeOf(adjust[1] as string);
    const said = (adjust[2] as string).trim().slice(0, REPORT_TEXT_MAX);
    return code === null || said.length < 3 ? null : { kind: 'adjust_card', code, text: said };
  }

  const canon = canonical(text);

  const digit = DIGIT_FORM.exec(canon);
  if (digit) {
    const decision = DECISION_OF_DIGIT[digit[1] as '1' | '2' | '3'];
    if (digit[2] === undefined) return { kind: 'decide_card', decision };
    const code = codeOf(digit[2]);
    return code === null ? null : { kind: 'decide_card', decision, code };
  }

  const word = WORD_FORM.exec(canon);
  if (word) {
    const code = codeOf(word[2] as string);
    return code === null
      ? null
      : {
          kind: 'decide_card',
          decision: DECISION_OF_WORD[word[1] as keyof typeof DECISION_OF_WORD],
          code,
        };
  }

  const show = SHOW_FORM.exec(canon);
  if (show) {
    const code = codeOf(show[1] as string);
    return code === null ? null : { kind: 'show_card', code };
  }

  const keyword = canon.replace(/[.!]+$/, '');
  return Object.hasOwn(KEYWORDS, keyword) ? (KEYWORDS[keyword] as ParsedCommand) : null;
}

/** O comando como o evento `message.received` o carrega (`{ kind, args }`, IMPLEMENTATION.md §6.3). */
export function toEventCommand(command: ParsedCommand): {
  kind: string;
  args: Record<string, unknown>;
} {
  const { kind, ...args } = command;
  return { kind, args };
}

/** O inverso de `toEventCommand`: valida pelo mesmo schema (um evento com comando que não existe é erro, não comando). */
export function fromEventCommand(value: {
  kind: string;
  args: Record<string, unknown>;
}): ParsedCommand {
  return ParsedCommand.parse({ kind: value.kind, ...value.args });
}
