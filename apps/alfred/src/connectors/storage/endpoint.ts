/**
 * O endereço do armazenamento (`R2_ENDPOINT`). A assinatura SigV4 e os bytes do vídeo viajam nele, então o destino não pode ser "qualquer
 * lugar": com conectores reais é `https://<conta>.r2.cloudflarestorage.com` (ou as variantes de jurisdição), sem credencial, caminho,
 * parâmetros nem porta. Só os serviços falsos (INV-013) usam `http://host:porta`.
 */
import { MediaStoreError } from './errors';

const R2_HOST = /^[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/;

export function parseMediaEndpoint(raw: string, mode: 'real' | 'fake'): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MediaStoreError('bad_destination', 'R2_ENDPOINT não é uma URL');
  }
  if (
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== '/'
  ) {
    throw new MediaStoreError(
      'bad_destination',
      'R2_ENDPOINT deve ser só a origem, sem credencial, caminho ou parâmetros',
    );
  }
  if (mode === 'real') {
    if (url.protocol !== 'https:' || url.port !== '' || !R2_HOST.test(url.hostname)) {
      throw new MediaStoreError(
        'bad_destination',
        'R2_ENDPOINT deve ser https://<conta>.r2.cloudflarestorage.com (a assinatura e os vídeos viajam nele)',
      );
    }
  } else if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new MediaStoreError('bad_destination', 'R2_ENDPOINT deve ser http ou https');
  }
  return url;
}

/** O nome do bucket entra no caminho: o formato do S3 (minúsculas, dígitos, ponto e hífen). */
export function assertBucketName(bucket: string): void {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('..')) {
    throw new MediaStoreError('bad_destination', 'R2_BUCKET não é um nome de bucket válido');
  }
}
