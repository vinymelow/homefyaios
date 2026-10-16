/**
 * As chaves do R2 FALSO (INV-013): constantes do CÓDIGO da falsa, claramente falsas, que só valem contra ela. São DOIS pares, como no R2
 * de verdade (G-106): o de escrita (executor) e o de leitura (API). O `fake-r2` recusa `PUT` com o par de leitura, então a separação de
 * privilégios é exercitada de ponta a ponta. Em `CONNECTORS_MODE=fake` os processos usam estas e nunca leem as chaves do R2 do ambiente.
 */
export const FAKE_R2_BUCKET = 'homefy-videos-fake';
export const FAKE_R2_WRITE_ACCESS_KEY = 'fake-r2-write-access-key-not-real';
export const FAKE_R2_WRITE_SECRET_KEY = 'fake-r2-write-secret-key-not-real';
export const FAKE_R2_READ_ACCESS_KEY = 'fake-r2-read-access-key-not-real';
export const FAKE_R2_READ_SECRET_KEY = 'fake-r2-read-secret-key-not-real';
