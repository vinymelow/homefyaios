/**
 * O transporte FALSO da voz (ADR-040 ponto 7; INV-013): determinístico, sem microfone nem rede. Só é criado para um `joinUrl`
 * `fake:`. Deixa o teste (de componente e de ponta a ponta) fazer o papel do dono e do Jarvis: dizer "confirmo 214" como se fosse o
 * dono, fazer o modelo falar e chamar a ferramenta de cliente `show_card`. O controle fica em `globalThis.__homefyVoiceFake`, que só
 * existe enquanto este transporte está conectado.
 */
import type {
  VoiceStatus,
  VoiceTranscript,
  VoiceTransport,
  VoiceTransportHandlers,
} from './transport';

export interface FakeVoiceControl {
  /** O dono diz `text` (uma fala final do usuário). */
  say(text: string): void;
  /** O modelo fala `text` (uma fala final do agente). */
  agentSays(text: string): void;
  /** O modelo chama uma ferramenta de cliente (`show_card`) e devolve o que a tela respondeu. */
  callClientTool(name: string, args: Record<string, unknown>): Promise<string>;
  /** O estado do microfone: `true` enquanto o microfone está aberto. */
  talking(): boolean;
  /** Os textos que o dono DIGITOU e a tela entregou à chamada (ADR-067). */
  sentTexts(): string[];
  status(): VoiceStatus;
  /** A conversa cai (a rede, o prazo). */
  drop(message?: string): void;
}

declare global {
  var __homefyVoiceFake: FakeVoiceControl | undefined;
}

export function createFakeTransport(): VoiceTransport {
  let handlers: VoiceTransportHandlers | null = null;
  let status: VoiceStatus = 'disconnected';
  let talking = false;
  let ordinal = 0;
  const transcripts: VoiceTranscript[] = [];
  const sentTexts: string[] = [];

  const setStatus = (next: VoiceStatus): void => {
    status = next;
    handlers?.onStatus(next);
  };
  const push = (
    speaker: 'user' | 'agent',
    text: string,
    medium: 'voice' | 'text' = 'voice',
  ): void => {
    ordinal += 1;
    transcripts.push({ ordinal, speaker, text, final: true, medium });
    handlers?.onTranscripts([...transcripts]);
  };

  const control: FakeVoiceControl = {
    say(text) {
      push('user', text);
      setStatus('thinking');
    },
    agentSays(text) {
      setStatus('speaking');
      push('agent', text);
      setStatus(talking ? 'listening' : 'idle');
    },
    async callClientTool(name, args) {
      if (handlers === null) throw new Error('a conversa falsa não está conectada');
      return handlers.onClientTool(name, args);
    },
    talking: () => talking,
    sentTexts: () => [...sentTexts],
    status: () => status,
    drop(message = 'a conversa falsa caiu') {
      handlers?.onError(new Error(message));
      setStatus('disconnected');
    },
  };

  return {
    kind: 'fake',
    async connect(_joinUrl, next) {
      handlers = next;
      setStatus('connecting');
      globalThis.__homefyVoiceFake = control;
      setStatus('idle');
    },
    setTalking(next) {
      talking = next;
      if (status !== 'disconnected' && status !== 'connecting') {
        setStatus(next ? 'listening' : 'idle');
      }
    },
    sendText(text) {
      sentTexts.push(text);
      push('user', text, 'text');
      setStatus('thinking');
    },
    async disconnect() {
      setStatus('disconnected');
      handlers = null;
      talking = false;
      if (globalThis.__homefyVoiceFake === control) globalThis.__homefyVoiceFake = undefined;
    },
  };
}
