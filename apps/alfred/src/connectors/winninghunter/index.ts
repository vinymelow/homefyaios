/**
 * Escolhe o leitor do WinningHunter pelo modo dos conectores (INV-013): `fake` em memória (as sementes, nenhuma rede); `fake` com
 * `WINNINGHUNTER_FAKE_URL` é o MESMO cliente apontado para o serviço `fake-winninghunter` (a pilha de ponta a ponta); `real` é a
 * conta de verdade, com a chave de pesquisa de LEITURA. O resto da Alfred só conhece `WinningHunterReader`.
 *
 * A chave de pesquisa vive só no processo dos agentes (INV-001; a configuração do `alfred-agents` é a única que a lê); o api e o
 * executor não a recebem.
 */
import type { WinningHunterReadConfig } from '../../config';
import { createWinningHunterReader } from './client';
import { FakeWinningHunter } from './fake/server';
import type { WinningHunterReader } from './reader';
import { FAKE_WINNINGHUNTER_API_KEY, WINNINGHUNTER_API_ORIGIN } from './version';

export type { WinningHunterReader } from './reader';
export {
  type WinningHunterCredits,
  type WinningHunterResult,
  type WinningHunterSearchKind,
  type WinningHunterSearchQuery,
} from './reader';
export { WinningHunterError, isWinningHunterError } from './errors';
export { createWinningHunterReader } from './client';

export interface WinningHunterFactoryOptions {
  /** Prazo de cada chamada, em ms. */
  timeoutMs?: number;
}

export function createWinningHunterReaderFor(
  config: WinningHunterReadConfig,
  options: WinningHunterFactoryOptions = {},
): WinningHunterReader | null {
  const timeout = options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs };
  // Conta não conectada (P-05): sem leitor. Quem chama responde ao dono que a descoberta ainda não está ligada (INV-011).
  if (config.mode === 'off') return null;
  if (config.mode === 'fake') {
    // A falsa de rede (ADR-037): o MESMO cliente, com a chave falsa, apontado para o serviço. Só o destino muda; as rotas são as de
    // sempre (`/v1/search`, `/v1/credits`), então o conector que roda contra o falso é o mesmo que roda contra a conta.
    if (config.fakeUrl !== undefined) {
      return createWinningHunterReader({
        baseUrl: config.fakeUrl,
        apiKey: FAKE_WINNINGHUNTER_API_KEY,
        mode: 'fake',
        ...timeout,
      });
    }
    return new FakeWinningHunter();
  }
  return createWinningHunterReader({
    baseUrl: WINNINGHUNTER_API_ORIGIN,
    apiKey: config.apiKey,
    mode: 'real',
    ...timeout,
  });
}
