/** A Meta FALSA pronta para uso: o servidor em memória (`FakeMeta`), o serviço de rede e o `fetch` em processo. */
export {
  FakeMeta,
  inProcessMetaFetch,
  type FakeAccount,
  type FakeCall,
  type FakeEntity,
  type FakeFault,
  type FakeMetric,
} from './server';
export { startFakeMetaService, type FakeMetaService, type FakeMetaServiceOptions } from './service';
export { parseFakeMetaUrl } from './remote';
