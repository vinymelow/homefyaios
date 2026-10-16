/**
 * A porta de entrada do conector da Ultravox: escolhe o cliente pelo modo da configuração (ADR-040; INV-013).
 *  - `real`: a Ultravox de verdade, só em `https://api.ultravox.ai`, com a chave do ambiente;
 *  - `fake` com `ULTRAVOX_FAKE_URL`: o mesmo cliente HTTP apontado para o serviço `fake-ultravox` (a pilha de ponta a ponta);
 *  - `fake` sem endereço: a Ultravox falsa DENTRO do processo (desenvolvimento e testes).
 * `off` não tem cliente: a voz não está configurada, e quem chama deve responder isso ao dono.
 */
import type { VoiceConfig } from '../../config';
import { createUltravoxClient, type UltravoxClient } from './client';
import { FakeUltravox } from './fake/server';
import { FAKE_ULTRAVOX_API_KEY, ULTRAVOX_API_ORIGIN } from './version';

export { FakeUltravox } from './fake/server';
export { createUltravoxClient, joinUrlAllowed } from './client';
export type { CreatedCall, UltravoxClient } from './client';
export { UltravoxError, isUltravoxError } from './errors';
export {
  buildCallRequest,
  VOICE_TOKEN_HEADER,
  VOICE_TOKEN_PATTERN,
  VOICE_TOKEN_REQUIREMENT,
  type CallRequestInput,
  type UltravoxCallRequest,
  type UltravoxHttpTool,
  type VoiceToolSpec,
} from './call-request';

/** A Ultravox falsa de dentro do processo: uma só por processo, para o teste e a rota enxergarem as mesmas chamadas. */
const inProcessFake = new FakeUltravox();
export const getInProcessFakeUltravox = (): FakeUltravox => inProcessFake;

export function createUltravoxFor(voice: VoiceConfig): UltravoxClient | null {
  switch (voice.mode) {
    case 'off':
      return null;
    case 'real':
      return createUltravoxClient({
        baseUrl: ULTRAVOX_API_ORIGIN,
        apiKey: voice.apiKey,
        mode: 'real',
      });
    case 'fake':
      return voice.fakeUrl === null
        ? inProcessFake
        : createUltravoxClient({
            baseUrl: voice.fakeUrl,
            apiKey: FAKE_ULTRAVOX_API_KEY,
            mode: 'fake',
          });
  }
}
