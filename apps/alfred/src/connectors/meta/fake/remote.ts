/**
 * O endereço da Meta falsa DE REDE (ADR-047 ponto 3; mesmo desenho do ADR-037): o serviço `fake-meta` (`http://fake-meta:4050`), sem
 * credencial, caminho nem parâmetros. Só existe em desenvolvimento e teste: a configuração recusa `META_MCP_FAKE_URL` com
 * `CONNECTORS_MODE=real` (INV-013). O cliente MCP usa o MESMO caminho (`/ads`), então o conector contra o falso é o mesmo que roda contra
 * a conta.
 */
import { ValidationError } from '@homefy/core';

export function parseFakeMetaUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError(
      'meta.bad_fake_url',
      'META_MCP_FAKE_URL deve ser uma URL http://host:porta',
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
      'meta.bad_fake_url',
      'META_MCP_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
  }
  return url;
}
