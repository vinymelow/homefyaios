/**
 * O lado cliente da Evolution falsa DE REDE (ADR-039 ponto 10; mesmo desenho do ADR-037): o endereço do serviço `fake-evolution`
 * (`http://fake-evolution:4020`), sem credencial, caminho nem parâmetros. Só existe em desenvolvimento e teste: a configuração
 * recusa `EVOLUTION_FAKE_URL` com `CONNECTORS_MODE=real` (INV-013).
 */
import { ValidationError } from '@homefy/core';

export function parseFakeEvolutionUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError(
      'evolution.bad_fake_url',
      'EVOLUTION_FAKE_URL deve ser uma URL http://host:porta',
    );
  }
  if (
    url.protocol !== 'http:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new ValidationError(
      'evolution.bad_fake_url',
      'EVOLUTION_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
  }
  return url;
}
