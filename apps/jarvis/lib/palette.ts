/**
 * A paleta de comandos (§12.4; ADR-039; RECONCILIATION G-61, G-98): o que cada texto digitado oferece. O WhatsApp e a paleta falam o
 * MESMO vocabulário (`parseOwnerCommand`, INV-023), então o dono aprende uma gramática só. Função pura: devolve DADOS (a ação que cada
 * item faria), e quem executa é o componente.
 *
 * A paleta nunca decide nada. "Aprovar", "rejeitar" e "adiar" ARMAM a resposta no cartão (como as teclas A, R e D) e o dono confirma
 * lá; "parar" abre a confirmação do kill switch já no nível pedido; "produto" abre o formulário já preenchido. O que a paleta
 * não sabe fazer (custos, ainda sem tela) ela diz, em vez de fingir.
 */
import { parseOwnerCommand, type CardDecision, type ParsedCommand } from '@homefy/contracts';
import { LEVEL_LABEL } from './killswitch';

export type PaletteAction =
  | { kind: 'navigate'; href: string }
  | { kind: 'arm'; code: number; decision: CardDecision }
  | { kind: 'killswitch'; level: 1 | 2 | 3 | null }
  | { kind: 'submit'; sourceUrl: string; supplier: string; notes: string }
  | { kind: 'help' }
  /** Só explica (falta o código, a tela ainda não existe): Enter nele não faz nada. */
  | { kind: 'note' };

export interface PaletteItem {
  id: string;
  label: string;
  detail: string;
  action: PaletteAction;
}

export const DECISION_VERB: Record<CardDecision, string> = {
  approve: 'Aprovar',
  reject: 'Rejeitar',
  defer: 'Adiar',
};

const SCREENS: readonly { href: string; label: string; aliases: readonly string[] }[] = [
  { href: '/', label: 'Jarvis', aliases: ['inicio', 'home', 'voz'] },
  { href: '/system-control', label: 'System Control', aliases: ['departamentos', 'controle'] },
  { href: '/ajustes', label: 'Ajustes', aliases: ['menu', 'operacao'] },
  { href: '/nucleo', label: 'Núcleo', aliases: ['hud'] },
  { href: '/pipeline', label: 'Pipeline', aliases: ['produtos', 'catalogo'] },
  { href: '/descoberta', label: 'Descoberta', aliases: ['lote', 'winners', 'dossie'] },
  { href: '/decisions', label: 'Decisões', aliases: ['cartoes', 'aprovacoes'] },
  { href: '/creatives', label: 'Criativos', aliases: ['videos', 'ugc', 'revisao'] },
  {
    href: '/biblioteca',
    label: 'Biblioteca',
    aliases: ['ativos', 'paginas', 'imagens', 'codigo', 'html'],
  },
  { href: '/settings', label: 'Configurações', aliases: ['ajustes', 'passkeys', 'sessoes'] },
  { href: '/submit', label: 'Novo produto', aliases: ['enviar produto'] },
];

/** Minúsculas e sem acento, para "decisoes" achar "Decisões". */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const screenItem = (screen: (typeof SCREENS)[number]): PaletteItem => ({
  id: `go:${screen.href}`,
  label: `Ir para ${screen.label}`,
  detail: screen.href === '/submit' ? 'Abre o formulário de novo produto.' : 'Abre a tela.',
  action: { kind: 'navigate', href: screen.href },
});

/** As telas cujo nome (ou apelido) começa por alguma palavra do texto digitado. Texto vazio: todas. */
function screensFor(text: string): PaletteItem[] {
  const query = normalize(text);
  if (query === '') return SCREENS.map(screenItem);
  return SCREENS.filter((screen) =>
    [screen.label, ...screen.aliases].some(
      (name) =>
        normalize(name)
          .split(' ')
          .some((word) => word.startsWith(query)) || normalize(name).startsWith(query),
    ),
  ).map(screenItem);
}

/** O domínio do link, sem `www.`: é o fornecedor que o formulário sugere (o mesmo que o WhatsApp usa, G-91). */
export function supplierOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').slice(0, 80);
  } catch {
    return '';
  }
}

function commandItem(command: ParsedCommand): PaletteItem {
  switch (command.kind) {
    case 'decide_card':
      if (command.code === undefined) {
        return {
          id: 'need-code',
          label: 'Qual cartão?',
          detail: 'Diga o cartão: por exemplo "aprovar 214".',
          action: { kind: 'note' },
        };
      }
      return {
        id: `arm:${command.decision}:${command.code}`,
        label: `${DECISION_VERB[command.decision]} o cartão ${command.code}`,
        detail:
          'Abre o cartão com a resposta armada. Nada é decidido até você confirmar nele (Enter).',
        action: { kind: 'arm', code: command.code, decision: command.decision },
      };
    case 'show_card':
      return {
        id: `card:${command.code}`,
        label: `Abrir o cartão ${command.code}`,
        detail: 'Mostra o cartão inteiro, sem armar resposta nenhuma.',
        action: { kind: 'navigate', href: `/decisions/${command.code}` },
      };
    case 'status':
      return {
        id: 'status',
        label: 'Ver o estado do sistema',
        detail: 'Abre o Núcleo.',
        action: { kind: 'navigate', href: '/' },
      };
    case 'costs':
      return {
        id: 'costs',
        label: 'Custos',
        detail: 'A tela de custos entra com o marco que produz esses dados.',
        action: { kind: 'note' },
      };
    case 'submit_product': {
      const supplier = supplierOf(command.url);
      return {
        id: 'submit',
        label: `Enviar o produto de ${supplier || 'este link'}`,
        detail:
          'Abre o formulário já com o link e as notas. Você confere o custo e envia; nada é enviado antes.',
        action: { kind: 'submit', sourceUrl: command.url, supplier, notes: command.notes },
      };
    }
    case 'raise_killswitch':
      return {
        id: `killswitch:${command.level}`,
        label: `Subir o kill switch para ${command.level} · ${LEVEL_LABEL[command.level]}`,
        detail: 'Abre a confirmação já nesse nível. Nada muda até você confirmar.',
        action: { kind: 'killswitch', level: command.level },
      };
    case 'resume':
      return {
        id: 'resume',
        label: 'Retomar (baixar o kill switch)',
        detail: 'Abre o kill switch. Baixar o nível pede um motivo e a sua passkey.',
        action: { kind: 'killswitch', level: null },
      };
    case 'report_failure':
      return {
        id: `report:${command.code}`,
        label: `Reportar falha no cartão ${command.code}`,
        detail:
          'Abre o cartão. Use o botão "Reportar falha" da entrega: nada é enviado antes de você confirmar.',
        action: { kind: 'navigate', href: `/decisions/${command.code}` },
      };
    case 'adjust_card':
      return {
        id: `adjust:${command.code}`,
        label: `Ajustar a lição do cartão ${command.code}`,
        detail:
          'Abre o cartão. Use o botão "Ajustar" nele: nada é enviado antes de você confirmar.',
        action: { kind: 'navigate', href: `/decisions/${command.code}` },
      };
    case 'help':
      return {
        id: 'help',
        label: 'Ver os comandos',
        detail: 'A lista do que a paleta entende.',
        action: { kind: 'help' },
      };
  }
}

/** Os itens que o texto digitado oferece: primeiro o comando que ele é (se for um), depois as telas que ele nomeia. */
export function paletteItems(text: string): PaletteItem[] {
  const command = parseOwnerCommand(text.trim());
  return [...(command ? [commandItem(command)] : []), ...screensFor(text)];
}

/** A gramática que a paleta entende (a mesma do WhatsApp). */
export const HELP_LINES: readonly { example: string; meaning: string }[] = [
  {
    example: 'aprovar 214',
    meaning: 'abre o cartão 214 com a aprovação armada; você confirma nele',
  },
  { example: 'rejeitar 214', meaning: 'o mesmo, com a rejeição' },
  { example: 'adiar 214', meaning: 'o mesmo, com o adiamento' },
  { example: 'cartao 214', meaning: 'abre o cartão 214, sem armar nada' },
  { example: 'produto <link> notas', meaning: 'abre o formulário de novo produto já preenchido' },
  {
    example: 'sem escala · pausar anuncios · parar',
    meaning: 'abre o kill switch já no nível 1, 2 ou 3',
  },
  { example: 'retomar', meaning: 'abre o kill switch (baixar o nível pede a passkey)' },
  { example: 'status', meaning: 'abre o Núcleo' },
  { example: 'pipeline, decisões, configurações', meaning: 'vai para a tela' },
];
