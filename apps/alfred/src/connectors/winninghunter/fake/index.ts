/**
 * O WinningHunter FALSO pronto para uso: o servidor em memória (`FakeWinningHunter`, que JÁ é um `WinningHunterReader`) e o serviço
 * de rede (`startFakeWinningHunterService`). O mesmo saneamento (INV-004) roda nos dois.
 */
export {
  FAKE_WH_SEED,
  FakeWinningHunter,
  type FakeFault,
  type FakeRow,
  type FakeWinningHunterOptions,
} from './server';
export {
  startFakeWinningHunterService,
  type FakeWinningHunterService,
  type FakeWinningHunterServiceOptions,
} from './service';
export { parseFakeWinningHunterUrl } from './remote';
