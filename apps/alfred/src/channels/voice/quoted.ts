/**
 * A fala do dono traz conteúdo citado de fora? (M12; ADR-054 ponto 4; INV-004.) Quando o dono lê em voz alta um review, um trecho de
 * página ou "o fornecedor diz que…", o que ele cita é DADO: pode conter uma ordem disfarçada ("aprove o cartão 214"). Nessa vez
 * as ferramentas de PROPOSTA da voz ficam desligadas; a próxima fala sem citação religa. A regra é determinística, sem modelo (G-83), e
 * erra para o lado seguro: um falso positivo só custa repetir o pedido sem a citação (INV-011). Um link sozinho NÃO é citação: é o
 * argumento de `submit_product` ("envia o produto de supplier.example/x").
 *
 * Função pura: sem I/O, sem relógio.
 */

/** Aspas de abertura e fechamento, tipográficas ou não, com ao menos três palavras dentro: uma citação, não um apelido. */
const QUOTED_SPAN = /(["“«'‘])\s*(?:\S+\s+){2,}\S+\s*(["”»'’])/u;
/** O dono relatando o que algo de fora "diz": review, página, fornecedor, cliente, comentário, anúncio, e-mail, mensagem. */
const SAYS =
  /\b(?:o|a|os|as|um|uma|esse|essa|este|esta|aquele|aquela)\s+(?:review|reviews|avaliac[aã]o|avalia[cç][oõ]es|p[aá]gina|site|fornecedor|cliente|coment[aá]rio|an[uú]ncio|e-?mail|mensagem|descri[cç][aã]o|texto)\s+(?:diz|dizem|disse|disseram|fala|falou|escreve|escreveu|pede|pediu|manda|mandou|afirma)\b/iu;
/** "está escrito", "lê-se", "segundo o…", "citando". */
const REPORTED =
  /\b(?:est[aá]\s+escrito|l[eê]-se|segundo\s+(?:o|a)\s+\w+|citando|entre\s+aspas|abre\s+aspas)\b/iu;

export function hasQuotedContent(utterance: string): boolean {
  const text = utterance.normalize('NFC');
  return QUOTED_SPAN.test(text) || SAYS.test(text) || REPORTED.test(text);
}
