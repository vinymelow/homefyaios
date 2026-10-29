import { describe, expect, it } from 'vitest';
import {
  COMMAND_NOTES_MAX,
  COMMAND_TEXT_MAX,
  COMMAND_URL_MAX,
  ParsedCommand,
  fromEventCommand,
  parseOwnerCommand,
  toEventCommand,
  type ParsedCommand as Command,
} from '../src';

// Invisíveis montados por código (o arquivo não os guarda, e o lint de espaço irregular não precisa de exceção).
const LRM = String.fromCodePoint(0x200e);
const RLM = String.fromCodePoint(0x200f);
const ZWSP = String.fromCodePoint(0x200b);

// INV-004, INV-015, INV-025 — a gramática dos comandos do dono (ADR-039). Interpretador determinístico: o que não casa INTEIRO
// não é comando, e nada que o dono escreve vira instrução por semelhança.

const decide = (decision: 'approve' | 'reject' | 'defer', code?: number): Command =>
  code === undefined ? { kind: 'decide_card', decision } : { kind: 'decide_card', decision, code };

describe('decidir um cartão', () => {
  it.each([
    ['1', decide('approve')],
    ['2', decide('reject')],
    ['3', decide('defer')],
    ['1 214', decide('approve', 214)],
    ['2 #214', decide('reject', 214)],
    ['3 214', decide('defer', 214)],
    ['  1   214  ', decide('approve', 214)],
    ['1.', decide('approve')],
    ['1 214!', decide('approve', 214)],
    ['1 000214', decide('approve', 214)],
    ['aprovar 214', decide('approve', 214)],
    ['Aprovar #214', decide('approve', 214)],
    ['REJEITAR 214', decide('reject', 214)],
    ['adiar 214.', decide('defer', 214)],
    [`${LRM}1${RLM}`, decide('approve')], // marcas de direção que o WhatsApp deixa
  ])('%j vira %j', (text, expected) => {
    expect(parseOwnerCommand(text)).toEqual(expected);
  });

  it.each([
    '4',
    '0',
    '12',
    '1214', // sem espaço não é código
    '1 obrigado', // texto depois do número: nada de aprovar por semelhança
    '1 214 ok',
    'ok 1',
    'sim',
    'não',
    'aprovar', // com palavra, o código é obrigatório
    'aprovar 0',
    'aprovar 1234567890', // mais de 9 dígitos
    '1 0',
    '1 1234567890',
    '👍',
    '',
    '   ',
  ])('%j não é comando', (text) => {
    expect(parseOwnerCommand(text)).toBeNull();
  });
});

describe('reenviar um cartão', () => {
  it.each([
    ['CARTAO 214', 214],
    ['cartão 214', 214],
    ['Cartão #214', 214],
    ['ver 214', 214],
    ['VER #7', 7],
  ])('%j reenvia o cartão %i', (text, code) => {
    expect(parseOwnerCommand(text)).toEqual({ kind: 'show_card', code });
  });

  it.each(['cartao', 'cartao 0', 'cartao abc', 'ver', 'cartao 214 214'])(
    '%j não é comando',
    (text) => {
      expect(parseOwnerCommand(text)).toBeNull();
    },
  );
});

describe('palavras-chave', () => {
  it.each([
    ['STATUS', { kind: 'status' }],
    ['status', { kind: 'status' }],
    ['Status!', { kind: 'status' }],
    ['CUSTOS', { kind: 'costs' }],
    ['custo', { kind: 'costs' }],
    ['AJUDA', { kind: 'help' }],
    ['comandos', { kind: 'help' }],
    ['help', { kind: 'help' }],
    ['?', { kind: 'help' }],
    ['RETOMAR', { kind: 'resume' }],
    ['retomar.', { kind: 'resume' }],
    ['SEM ESCALA', { kind: 'raise_killswitch', level: 1 }],
    ['sem   escala', { kind: 'raise_killswitch', level: 1 }],
    ['PAUSAR ANUNCIOS', { kind: 'raise_killswitch', level: 2 }],
    ['pausar anúncios', { kind: 'raise_killswitch', level: 2 }],
    ['Pausar anúncio', { kind: 'raise_killswitch', level: 2 }],
    ['PARAR', { kind: 'raise_killswitch', level: 3 }],
    ['parar!', { kind: 'raise_killswitch', level: 3 }],
    [' Parar ', { kind: 'raise_killswitch', level: 3 }],
  ] as const)('%j vira %j', (text, expected) => {
    expect(parseOwnerCommand(text)).toEqual(expected);
  });

  it.each([
    'parar tudo',
    'por favor PARAR',
    'não quero parar',
    'status do produto',
    'pausar',
    'sem escalar',
    'retomar tudo',
    'constructor',
    'toString',
    '__proto__',
    'hasOwnProperty',
  ])('%j não é comando (a mensagem inteira precisa casar)', (text) => {
    expect(parseOwnerCommand(text)).toBeNull();
  });
});

describe('PRODUTO <link> <notas>', () => {
  it('traz o link e as notas', () => {
    expect(
      parseOwnerCommand('PRODUTO https://www.aliexpress.com/item/123.html Casa e cozinha'),
    ).toEqual({
      kind: 'submit_product',
      url: 'https://www.aliexpress.com/item/123.html',
      notes: 'Casa e cozinha',
    });
  });

  it('as notas podem estar vazias, ter várias linhas e o comando pode vir em minúsculas', () => {
    expect(parseOwnerCommand('produto http://exemplo.com/p/abc')).toEqual({
      kind: 'submit_product',
      url: 'http://exemplo.com/p/abc',
      notes: '',
    });
    expect(parseOwnerCommand('Produto https://exemplo.com/p/abc\nlinha 1\nlinha 2')).toEqual({
      kind: 'submit_product',
      url: 'https://exemplo.com/p/abc',
      notes: 'linha 1\nlinha 2',
    });
  });

  it('tira o que o WhatsApp e a pontuação grudam no link', () => {
    for (const token of [
      '<https://exemplo.com/p/abc>',
      '(https://exemplo.com/p/abc)',
      '"https://exemplo.com/p/abc"',
      'https://exemplo.com/p/abc.',
      'https://exemplo.com/p/abc,',
    ]) {
      expect(parseOwnerCommand(`PRODUTO ${token}`)).toMatchObject({
        kind: 'submit_product',
        url: 'https://exemplo.com/p/abc',
      });
    }
  });

  it('o link é normalizado pelo URL (sem decidir nada pelo dono)', () => {
    expect(parseOwnerCommand('PRODUTO HTTPS://Exemplo.COM')).toMatchObject({
      url: 'https://exemplo.com/',
    });
  });

  it('as notas são cortadas no teto do envio de produto', () => {
    const result = parseOwnerCommand(
      `PRODUTO https://exemplo.com/p x${'y'.repeat(COMMAND_NOTES_MAX * 2)}`,
    );
    expect(result).toMatchObject({ kind: 'submit_product' });
    expect((result as { notes: string }).notes).toHaveLength(COMMAND_NOTES_MAX);
  });

  it.each([
    'PRODUTO',
    'PRODUTO   ',
    'PRODUTOS https://exemplo.com/p',
    'PRODUTO exemplo.com/p', // sem esquema
    'PRODUTO ftp://exemplo.com/p',
    'PRODUTO javascript:alert(1)',
    'PRODUTO file:///etc/passwd',
    'PRODUTO https://',
    'PRODUTO <>',
    'quero o PRODUTO https://exemplo.com/p', // o comando abre a mensagem
  ])('%j não é comando', (text) => {
    expect(parseOwnerCommand(text)).toBeNull();
  });

  it('link acima do teto não é comando', () => {
    expect(
      parseOwnerCommand(`PRODUTO https://exemplo.com/${'a'.repeat(COMMAND_URL_MAX)}`),
    ).toBeNull();
  });
});

describe('FALHA <cartão> <texto> (M11; ADR-049 §1)', () => {
  it('traz o código e o texto do dono, como ele escreveu', () => {
    expect(parseOwnerCommand('FALHA 214 o preço está errado')).toEqual({
      kind: 'report_failure',
      code: 214,
      text: 'o preço está errado',
    });
    expect(parseOwnerCommand('reportar falha #9 O título diz "best seller".\nNão é.')).toEqual({
      kind: 'report_failure',
      code: 9,
      text: 'O título diz "best seller".\nNão é.',
    });
  });

  it('sem código ou sem texto não é comando (não se sabe qual entrega)', () => {
    expect(parseOwnerCommand('FALHA o preço está errado')).toBeNull();
    expect(parseOwnerCommand('FALHA 214')).toBeNull();
    expect(parseOwnerCommand('FALHA 214 ok')).toBeNull();
    expect(parseOwnerCommand('deu uma falha 214 aqui')).toBeNull();
  });

  it('o texto é cortado no teto da queixa', () => {
    const parsed = parseOwnerCommand(`FALHA 1 ${'a'.repeat(5000)}`);
    expect(parsed).toMatchObject({ kind: 'report_failure', code: 1 });
    expect((parsed as { text: string }).text).toHaveLength(2000);
  });
});

describe('AJUSTAR <cartão> <texto> (M11; ADR-049 §3)', () => {
  it('traz o código e o que mudar; sem texto não é comando', () => {
    expect(parseOwnerCommand('AJUSTAR #12 vale só para este produto')).toEqual({
      kind: 'adjust_card',
      code: 12,
      text: 'vale só para este produto',
    });
    expect(parseOwnerCommand('ajustar 12')).toBeNull();
  });
});

describe('limites e robustez', () => {
  it('mensagem enorme nunca é comando, mesmo começando por um', () => {
    expect(parseOwnerCommand(`1${' '.repeat(COMMAND_TEXT_MAX)}`)).toBeNull();
    expect(
      parseOwnerCommand(`PRODUTO https://exemplo.com/p ${'x'.repeat(COMMAND_TEXT_MAX)}`),
    ).toBeNull();
  });

  it('nunca lança, nem com lixo, e o que devolve sempre valida no schema', () => {
    let seed = 20261015;
    const next = (): number => {
      seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      return seed;
    };
    const alphabet = [
      '1',
      '2',
      '3',
      '#',
      ' ',
      '\n',
      '.',
      '!',
      'a',
      'P',
      'R',
      'O',
      'D',
      'U',
      'T',
      'é',
      ZWSP,
      '0',
      '9',
      'h',
      't',
      ':',
      '/',
    ];
    for (let i = 0; i < 4000; i += 1) {
      const length = next() % 30;
      let text = '';
      for (let j = 0; j < length; j += 1) text += alphabet[next() % alphabet.length];
      const result = parseOwnerCommand(text);
      if (result !== null) expect(ParsedCommand.safeParse(result).success).toBe(true);
    }
  });
});

describe('o comando no evento message.received', () => {
  it.each<Command>([
    decide('approve', 214),
    decide('reject'),
    { kind: 'show_card', code: 9 },
    { kind: 'status' },
    { kind: 'submit_product', url: 'https://exemplo.com/p', notes: 'n' },
    { kind: 'raise_killswitch', level: 3 },
    { kind: 'resume' },
    { kind: 'help' },
  ])('ida e volta de %j', (command) => {
    const wire = JSON.parse(JSON.stringify(toEventCommand(command)));
    expect(wire.args).not.toHaveProperty('kind');
    expect(fromEventCommand(wire)).toEqual(command);
  });

  it('o exemplo do catálogo de eventos é um comando válido', () => {
    expect(
      fromEventCommand({ kind: 'decide_card', args: { code: 214, decision: 'approve' } }),
    ).toEqual(decide('approve', 214));
  });

  it('um evento com comando desconhecido ou com campo a mais é erro, não comando', () => {
    expect(() => fromEventCommand({ kind: 'apagar_tudo', args: {} })).toThrow();
    expect(() => fromEventCommand({ kind: 'status', args: { extra: 1 } })).toThrow();
    expect(() => fromEventCommand({ kind: 'raise_killswitch', args: { level: 0 } })).toThrow();
  });
});
