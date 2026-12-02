/**
 * O transporte da voz do navegador (ADR-040 ponto 7; INV-013, INV-026): uma PORTA, para a tela não saber se fala com a Ultravox
 * ou com a falsa. O transporte REAL carrega o `ultravox-client` sob demanda (fora do orçamento de 250 KB da primeira carga); o FALSO
 * só é acionado por um `joinUrl` com o esquema `fake:`, que só o servidor em modo falso devolve. A chave da Ultravox nunca está
 * aqui: o navegador só recebe o endereço para entrar na chamada.
 */
import { UserFacingError } from '../api';

/** O estado da conversa, na linguagem do HUD (o mesmo do `ultravox-client`, sem acoplar a tela a ele). */
export type VoiceStatus =
  'disconnected' | 'connecting' | 'idle' | 'listening' | 'thinking' | 'speaking';

export interface VoiceTranscript {
  /** A posição da fala na conversa (ordena e identifica; uma fala em andamento reaparece com o mesmo número). */
  ordinal: number;
  speaker: 'user' | 'agent';
  text: string;
  /** `true`: a fala terminou (só a final do dono prova alguma coisa ao servidor). */
  final: boolean;
  /** Como a fala entrou: `text` é o que o dono DIGITOU (nunca prova nada ao servidor, ADR-067); sem o campo, é voz. */
  medium?: 'voice' | 'text';
}

export interface VoiceTransportHandlers {
  onStatus(status: VoiceStatus): void;
  onTranscripts(transcripts: readonly VoiceTranscript[]): void;
  /** O modelo chamou uma ferramenta de CLIENTE (`show_card`): quem a executa é a tela. Devolve o texto que o modelo recebe. */
  onClientTool(name: string, args: Record<string, unknown>): string | Promise<string>;
  /** A conversa acabou sem ninguém pedir (a rede caiu, o prazo venceu). */
  onError(error: Error): void;
}

export interface VoiceTransport {
  readonly kind: 'real' | 'fake';
  connect(joinUrl: string, handlers: VoiceTransportHandlers): Promise<void>;
  /** Abre ou fecha o microfone (mãos livres: aberto com a conversa; segurar para falar: só enquanto o botão está apertado). */
  setTalking(talking: boolean): void;
  /** O dono DIGITOU algo (ADR-067): entra na chamada como uma mensagem de texto do usuário. */
  sendText(text: string): void;
  disconnect(): Promise<void>;
}

export const INVALID_JOIN_URL = 'O endereço da conversa por voz não é válido.';

/** O navegador recusou abrir a conexão de voz (a política de segurança da página, ou a rede): a frase diz com quem era, para dar para corrigir. */
export function blockedMessage(joinUrl: string): string {
  let host = 'o servidor de voz';
  try {
    host = new URL(joinUrl).host;
  } catch {
    // fica o nome genérico
  }
  return `O navegador bloqueou a conexão de voz com ${host}. Nada foi gasto além da abertura da chamada. Avise o suporte com este endereço.`;
}

/** O endereço `fake:` só nasce no servidor em modo falso (INV-013). */
export const isFakeJoinUrl = (joinUrl: string): boolean => joinUrl.startsWith('fake:');

/** O endereço de entrada que o navegador aceita na Ultravox de verdade: nada de `javascript:` nem `data:`. */
export function isRealJoinUrl(joinUrl: string): boolean {
  try {
    const url = new URL(joinUrl);
    return (url.protocol === 'wss:' || url.protocol === 'https:') && url.username === '';
  } catch {
    return false;
  }
}

export async function createVoiceTransport(joinUrl: string): Promise<VoiceTransport> {
  if (isFakeJoinUrl(joinUrl)) return (await import('./fake-transport')).createFakeTransport();
  if (!isRealJoinUrl(joinUrl)) throw new UserFacingError(INVALID_JOIN_URL);
  return (await import('./ultravox-transport')).createUltravoxTransport();
}
