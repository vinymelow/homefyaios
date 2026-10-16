/**
 * O lado cliente do provedor de vídeo falso DE REDE (ADR-041, ponto 11; mesmo desenho do ADR-037): o endereço do serviço `fake-video`
 * (`http://fake-video:4040`), sem credencial, caminho nem parâmetros. Só existe em desenvolvimento e teste: a configuração recusa
 * `VIDEO_FAKE_URL` com `CONNECTORS_MODE=real` (INV-013).
 */
export function parseFakeVideoUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'http:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    return null;
  }
  return url;
}
