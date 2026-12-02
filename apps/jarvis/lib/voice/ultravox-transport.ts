/**
 * O transporte REAL da voz (ADR-040 ponto 7; INV-026): embrulha o `ultravox-client` (WebRTC) na porta `VoiceTransport`. Este módulo
 * inteiro só é carregado sob demanda, quando o dono começa uma conversa de verdade, então não entra nos 250 KB da primeira carga.
 *
 * Push-to-talk: o microfone começa mudo e só abre enquanto o dono segura o botão. O estado desejado do microfone é reaplicado a
 * cada mudança de estado da chamada, porque a trilha de áudio só existe depois de a chamada conectar.
 *
 * Conferido contra os tipos do `ultravox-client` 0.6.0: eventos `status`, `transcripts` e `error`; `registerToolImplementation`;
 * `muteMic`/`unmuteMic`; `joinCall`/`leaveCall`. A primeira conversa de verdade é um portão do dono (ADR-040).
 */
import { VOICE_CLIENT_TOOL_NAMES } from '@homefy/contracts';
import type * as UltravoxSdk from 'ultravox-client';
import type { UltravoxSession } from 'ultravox-client';
import { UserFacingError } from '../api';
import { blockedMessage, INVALID_JOIN_URL, isRealJoinUrl } from './transport';
import type {
  VoiceStatus,
  VoiceTranscript,
  VoiceTransport,
  VoiceTransportHandlers,
} from './transport';

type Sdk = typeof UltravoxSdk;

/** O SDK é carregado por aqui para o teste trocar por um de mentira (o real precisa de WebRTC). */
export type SdkLoader = () => Promise<Pick<Sdk, 'UltravoxSession'>>;

const STATUS: Record<string, VoiceStatus> = {
  disconnected: 'disconnected',
  disconnecting: 'disconnected',
  connecting: 'connecting',
  idle: 'idle',
  listening: 'listening',
  thinking: 'thinking',
  speaking: 'speaking',
};

export const mapStatus = (raw: string): VoiceStatus => STATUS[raw] ?? 'idle';

export function mapTranscripts(
  transcripts: ReadonlyArray<{
    text: string;
    isFinal: boolean;
    speaker: string;
    ordinal: number;
    medium?: string;
  }>,
): VoiceTranscript[] {
  return transcripts.map((t) => ({
    ordinal: t.ordinal,
    speaker: t.speaker === 'user' ? 'user' : 'agent',
    text: t.text,
    final: t.isFinal,
    // O que o dono digitou volta da Ultravox como mensagem do usuário com o meio `text`: nunca vale como fala (ADR-067).
    medium: t.medium === 'text' ? 'text' : 'voice',
  }));
}

export function createUltravoxTransport(
  load: SdkLoader = () => import('ultravox-client'),
): VoiceTransport {
  let session: UltravoxSession | null = null;
  let wantTalking = false;
  let connected = false;

  const applyMic = (): void => {
    if (session === null || !connected) return;
    if (wantTalking) session.unmuteMic();
    else session.muteMic();
  };

  return {
    kind: 'real',
    async connect(joinUrl: string, handlers: VoiceTransportHandlers) {
      // Defesa em profundidade: o servidor já só devolve wss/https, mas o navegador não entra em qualquer endereço.
      if (!isRealJoinUrl(joinUrl)) throw new UserFacingError(INVALID_JOIN_URL);
      const { UltravoxSession: Session } = await load();
      const next = new Session();
      session = next;
      for (const name of VOICE_CLIENT_TOOL_NAMES) {
        next.registerToolImplementation(name, (parameters) =>
          handlers.onClientTool(name, parameters),
        );
      }
      next.addEventListener('status', () => {
        const status = mapStatus(next.status);
        connected = status !== 'disconnected' && status !== 'connecting';
        handlers.onStatus(status);
        applyMic();
      });
      next.addEventListener('transcripts', () => {
        handlers.onTranscripts(mapTranscripts(next.transcripts));
      });
      next.addEventListener('error', (event) => {
        const error = (event as Event & { error?: unknown }).error;
        handlers.onError(error instanceof Error ? error : new Error('A conversa por voz caiu.'));
      });
      try {
        next.joinCall(joinUrl);
      } catch (error) {
        // O navegador recusa na hora um WebSocket que a política da página não permite (`SecurityError`): sem isto o dono lia só "Algo deu errado" (G-210).
        if (error instanceof DOMException && error.name === 'SecurityError') {
          throw new UserFacingError(blockedMessage(joinUrl), { cause: error });
        }
        throw error;
      }
    },
    setTalking(talking) {
      wantTalking = talking;
      applyMic();
    },
    sendText(text) {
      session?.sendText(text);
    },
    async disconnect() {
      const current = session;
      session = null;
      connected = false;
      wantTalking = false;
      await current?.leaveCall();
    },
  };
}
