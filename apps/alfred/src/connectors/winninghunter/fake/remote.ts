/**
 * O endereço do WinningHunter falso DE REDE (ADR-044 §4; mesmo desenho do ADR-037): o serviço `fake-winninghunter`
 * (`http://fake-winninghunter:4040`), sem credencial, caminho nem parâmetros. Só existe em desenvolvimento e teste: a configuração
 * recusa `WINNINGHUNTER_FAKE_URL` com `CONNECTORS_MODE=real` (INV-013). O cliente aponta a base para este endereço e usa as MESMAS
 * rotas (`/v1/search`, `/v1/credits`), então o conector contra o falso é o mesmo que roda contra a conta.
 */
import { ValidationError } from '@homefy/core';

export function parseFakeWinningHunterUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError(
      'winninghunter.bad_fake_url',
      'WINNINGHUNTER_FAKE_URL deve ser uma URL http://host:porta',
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
      'winninghunter.bad_fake_url',
      'WINNINGHUNTER_FAKE_URL deve ser http://host:porta, sem credencial, caminho ou parâmetros',
    );
  }
  return url;
}
