/**
 * A conversa com o Alfred na gaveta (§12.4, §13.1; RECONCILIATION G-90; INV-004, INV-025): como cada mensagem e cada canal aparecem,
 * sempre em palavras. Funções puras: o que a tela mostra sai daqui, e estado nunca é só cor.
 *
 * O texto de quem não é o dono nunca chega aqui (a API manda a entrada ignorada SEM corpo); o corpo que existe é o que o dono
 * escreveu ou o que o Alfred mandou a ele, e a tela o mostra como TEXTO, sem interpretar nada.
 */
import type { MessageView, OverviewResponse, ParsedCommandKind } from '@homefy/contracts';
import type { Tone } from './describe-event';
import { formatDateTime } from './format';

export const KIND_LABEL: Record<MessageView['kind'], string> = {
  command: 'Comando',
  text: 'Mensagem',
  card: 'Cartão',
  briefing: 'Briefing',
  alert: 'Alerta',
  reply: 'Resposta',
};

const COMMAND_LABEL: Record<ParsedCommandKind, string> = {
  decide_card: 'decisão de cartão',
  show_card: 'pedido de cartão',
  status: 'pedido de status',
  costs: 'pedido de custos',
  submit_product: 'envio de produto',
  raise_killswitch: 'kill switch',
  report_failure: 'falha reportada',
  adjust_card: 'ajuste de lição',
  resume: 'pedido de retomar',
  help: 'pedido de ajuda',
};

/** O comando que o analisador entendeu. Um comando que este Jarvis não conhece aparece pelo nome que veio. */
export const commandLabel = (kind: string): string =>
  COMMAND_LABEL[kind as ParsedCommandKind] ?? kind;

const IGNORED_LABEL: Record<NonNullable<MessageView['ignoredReason']>, string> = {
  not_operator: 'não veio do seu número',
  group: 'veio de um grupo',
  from_me: 'foi enviada pelo próprio número do Alfred',
  not_text: 'não era texto',
  forwarded: 'era uma mensagem encaminhada',
  too_old: 'chegou velha demais',
  unverified_sender: 'o remetente não pôde ser confirmado',
};

const attempts = (n: number): string => `${n} ${n === 1 ? 'tentativa' : 'tentativas'}`;

/** O estado de uma mensagem, em uma frase, com o tom que decide o ícone (nunca só a cor). */
export function describeStatus(message: MessageView): { text: string; tone: Tone } {
  if (message.direction === 'in') {
    switch (message.status) {
      case 'received':
        return { text: 'Recebida; ainda sendo tratada', tone: 'neutral' };
      case 'handled':
        return {
          text: message.command
            ? `Entendida como ${commandLabel(message.command)}`
            : 'Recebida; não é um comando',
          tone: 'neutral',
        };
      case 'ignored':
        return {
          text: `Ignorada: ${message.ignoredReason ? IGNORED_LABEL[message.ignoredReason] : 'sem motivo registrado'}`,
          tone: 'warn',
        };
      default:
        return { text: message.status, tone: 'neutral' };
    }
  }
  switch (message.status) {
    case 'queued':
      return {
        text: message.scheduledFor
          ? `Na fila, programada para ${formatDateTime(message.scheduledFor)}`
          : 'Na fila para sair',
        tone: 'neutral',
      };
    case 'sending':
      return { text: 'Enviando…', tone: 'neutral' };
    case 'sent':
      return {
        text: message.sentAt ? `Enviada em ${formatDateTime(message.sentAt)}` : 'Enviada',
        tone: 'neutral',
      };
    case 'failed':
      return { text: `Falhou depois de ${attempts(message.attempts)}`, tone: 'alert' };
    case 'skipped':
      return {
        text: 'Não enviada: o cartão já foi decidido ou venceu antes de sair',
        tone: 'neutral',
      };
    default:
      return { text: message.status, tone: 'neutral' };
  }
}

// --- Saúde dos canais (Núcleo, §13.1) -------------------------------------------------------------------------------

type Channels = OverviewResponse['channels'];

/** O que cada componente em alerta do WhatsApp quer dizer para o dono (ADR-039). */
const WHATSAPP_COMPONENT_LABEL: Record<string, string> = {
  evolution: 'envio de mensagens',
  'evolution-contract': 'formato das respostas da Evolution',
  'evolution-webhook': 'recebimento de mensagens',
};

export const whatsappComponentLabel = (component: string): string =>
  WHATSAPP_COMPONENT_LABEL[component] ?? component;

/** Como um canal está: `ok` funciona; `idle` ainda não foi usado (ou está desligado de propósito); `warn` pede uma decisão; `alert` está com problema. */
export type ChannelTone = 'ok' | 'idle' | 'warn' | 'alert';

export function describeWhatsapp(state: Channels['whatsapp']['state']): {
  text: string;
  tone: ChannelTone;
} {
  switch (state) {
    case 'ok':
      return { text: 'Funcionando', tone: 'ok' };
    case 'idle':
      return { text: 'Sem conversa ainda', tone: 'idle' };
    case 'degraded':
      return { text: 'Com problema', tone: 'alert' };
  }
}

export function describeVoice(voice: Channels['voice']): { text: string; tone: ChannelTone } {
  switch (voice.state) {
    case 'off':
      return { text: 'Desligada neste ambiente', tone: 'idle' };
    case 'needs_cap':
      return { text: 'Falta definir o teto diário', tone: 'warn' };
    case 'ready':
      return { text: 'Pronta', tone: 'ok' };
    case 'cap_reached':
      return { text: 'Teto de hoje usado', tone: 'warn' };
  }
}

/** Quanto da voz o dia já gastou contra o teto, em minutos inteiros; sem teto, diz que não há (nunca um zero inventado). */
export function voiceUsage(voice: Channels['voice']): string {
  if (voice.state === 'off') return 'sem dados (a voz está desligada)';
  if (voice.capMinutes === null) return 'sem teto definido';
  return `${Math.floor(voice.usedSeconds / 60)} de ${voice.capMinutes} min`;
}
