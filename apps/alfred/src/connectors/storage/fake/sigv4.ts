/**
 * O verificador de assinatura SigV4 do R2 FALSO (M5; ADR-041, ponto 6): reconstrói a assinatura a partir da RECEITA do S3 (pedido
 * canônico, string a assinar, cadeia de HMAC), sem usar o `aws4fetch` que assina no adaptador. Se os dois concordam, o adaptador assina
 * como o S3 manda; se divergem, o teste do adaptador falha aqui e não só na primeira escrita de verdade (portão do dono, P3).
 *
 * Confere também o que o S3 exige além da conta: `host`, `x-amz-date` e `x-amz-content-sha256` entre os cabeçalhos assinados, o
 * escopo (`<data>/auto/s3/aws4_request`), a data do pedido dentro de 15 minutos do relógio e a chave de acesso conhecida.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type SigV4Failure =
  | 'AuthorizationHeaderMalformed'
  | 'InvalidAccessKeyId'
  | 'RequestTimeTooSkewed'
  | 'SignatureDoesNotMatch';

export type SigV4Result =
  { ok: true; accessKeyId: string; payloadHash: string } | { ok: false; code: SigV4Failure };

export interface SigV4Request {
  method: string;
  /** O caminho como chegou (já codificado), sem a consulta. */
  path: string;
  /** A consulta como chegou, sem o `?`. */
  rawQuery: string;
  /** Cabeçalhos em minúsculas. */
  headers: Readonly<Record<string, string | undefined>>;
}

const REGIONS = new Set(['auto', 'us-east-1']);
const MAX_SKEW_MS = 15 * 60 * 1000;

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');
const hmac = (key: Buffer | string, text: string): Buffer =>
  createHmac('sha256', key).update(text).digest();
const rfc3986 = (s: string): string =>
  s.replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function canonicalPath(path: string): string {
  return path
    .split('/')
    .map((segment) => {
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        /* segmento já inválido: assina como veio */
      }
      return rfc3986(encodeURIComponent(decoded));
    })
    .join('/');
}

function canonicalQuery(rawQuery: string): string {
  if (rawQuery === '') return '';
  return rawQuery
    .split('&')
    .filter((pair) => pair !== '')
    .map((pair) => {
      const at = pair.indexOf('=');
      const name = at < 0 ? pair : pair.slice(0, at);
      const value = at < 0 ? '' : pair.slice(at + 1);
      const decode = (s: string): string => {
        try {
          return decodeURIComponent(s.replace(/\+/g, ' '));
        } catch {
          return s;
        }
      };
      return [
        rfc3986(encodeURIComponent(decode(name))),
        rfc3986(encodeURIComponent(decode(value))),
      ] as const;
    })
    .sort(([k1, v1], [k2, v2]) => (k1 < k2 ? -1 : k1 > k2 ? 1 : v1 < v2 ? -1 : v1 > v2 ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

export function verifySigV4(
  request: SigV4Request,
  secretFor: (accessKeyId: string) => string | undefined,
  nowMs: number,
): SigV4Result {
  const header = request.headers.authorization;
  const m =
    /^AWS4-HMAC-SHA256 Credential=([^/,\s]+)\/(\d{8})\/([^/,\s]+)\/([^/,\s]+)\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(
      header ?? '',
    );
  if (!m) return { ok: false, code: 'AuthorizationHeaderMalformed' };
  const [, accessKeyId, date, region, service, signedHeadersText, signature] = m as unknown as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  if (service !== 's3' || !REGIONS.has(region))
    return { ok: false, code: 'AuthorizationHeaderMalformed' };

  const amz = request.headers['x-amz-date'];
  if (!amz || !/^\d{8}T\d{6}Z$/.test(amz) || amz.slice(0, 8) !== date)
    return { ok: false, code: 'AuthorizationHeaderMalformed' };
  const requestMs = Date.UTC(
    Number(amz.slice(0, 4)),
    Number(amz.slice(4, 6)) - 1,
    Number(amz.slice(6, 8)),
    Number(amz.slice(9, 11)),
    Number(amz.slice(11, 13)),
    Number(amz.slice(13, 15)),
  );
  if (Math.abs(nowMs - requestMs) > MAX_SKEW_MS) return { ok: false, code: 'RequestTimeTooSkewed' };

  const signedHeaders = signedHeadersText.split(';');
  const sorted = [...signedHeaders].sort();
  if (signedHeaders.join(';') !== sorted.join(';'))
    return { ok: false, code: 'AuthorizationHeaderMalformed' };
  for (const required of ['host', 'x-amz-date', 'x-amz-content-sha256']) {
    if (!signedHeaders.includes(required))
      return { ok: false, code: 'AuthorizationHeaderMalformed' };
  }

  const secret = secretFor(accessKeyId);
  if (secret === undefined) return { ok: false, code: 'InvalidAccessKeyId' };

  const payloadHash = request.headers['x-amz-content-sha256'] ?? '';
  const canonicalHeaders = signedHeaders
    .map((name) => `${name}:${(request.headers[name] ?? '').trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const canonicalRequest = [
    request.method.toUpperCase(),
    canonicalPath(request.path),
    canonicalQuery(request.rawQuery),
    canonicalHeaders,
    signedHeadersText,
    payloadHash,
  ].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), 's3'), 'aws4_request');
  const expected = hmac(signingKey, stringToSign);
  const given = Buffer.from(signature, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, code: 'SignatureDoesNotMatch' };
  }
  return { ok: true, accessKeyId, payloadHash };
}
