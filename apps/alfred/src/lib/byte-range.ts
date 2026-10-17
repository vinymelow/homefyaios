/**
 * O cabeçalho `Range` de uma requisição de vídeo (RFC 9110, §14.2), no único formato que o navegador usa para tocar e pular num
 * `<video>`: UM trecho de bytes. A função é pura (o proxy do vídeo, M5, a usa antes de pedir qualquer byte ao armazenamento).
 *
 * O que o servidor pode ignorar, ele ignora e manda o arquivo inteiro: a unidade que não é `bytes`, vários trechos de uma vez, um
 * trecho malformado ou com o fim antes do começo. O que é bem escrito mas não existe no arquivo (começa depois do último byte, ou um
 * sufixo de zero bytes) é `unsatisfiable` (416, com o tamanho no `Content-Range`).
 */
export type ByteRange =
  /** Sem `Range` útil: a resposta é o arquivo inteiro (200). */
  | { kind: 'full' }
  /** Do byte `start` ao `end`, os dois incluídos e dentro do arquivo (206). */
  | { kind: 'partial'; start: number; end: number }
  /** O trecho está fora do arquivo (416). */
  | { kind: 'unsatisfiable' };

const SPEC = /^(\d*)-(\d*)$/;

const unsatisfiable: ByteRange = { kind: 'unsatisfiable' };

const whole = (totalBytes: number): ByteRange => ({
  kind: 'partial',
  start: 0,
  end: totalBytes - 1,
});

export function parseByteRange(header: string | undefined, totalBytes: number): ByteRange {
  if (header === undefined) return { kind: 'full' };
  const match = /^\s*bytes\s*=\s*(.*?)\s*$/i.exec(header);
  if (!match) return { kind: 'full' };
  const specs = (match[1] as string).split(',');
  if (specs.length !== 1) return { kind: 'full' };
  const spec = SPEC.exec((specs[0] as string).trim());
  if (!spec) return { kind: 'full' };
  const first = spec[1] as string;
  const last = spec[2] as string;

  if (first === '') {
    // `bytes=-N`: os últimos N bytes.
    if (last === '') return { kind: 'full' };
    const suffix = Number(last);
    if (!Number.isSafeInteger(suffix)) return totalBytes === 0 ? unsatisfiable : whole(totalBytes);
    if (suffix === 0 || totalBytes === 0) return unsatisfiable;
    return { kind: 'partial', start: Math.max(0, totalBytes - suffix), end: totalBytes - 1 };
  }

  const start = Number(first);
  if (!Number.isSafeInteger(start)) return unsatisfiable;
  if (last !== '') {
    const end = Number(last);
    if (Number.isSafeInteger(end) && end < start) return { kind: 'full' }; // malformado: ignora
    if (start >= totalBytes) return unsatisfiable;
    return {
      kind: 'partial',
      start,
      end: Number.isSafeInteger(end) ? Math.min(end, totalBytes - 1) : totalBytes - 1,
    };
  }
  if (start >= totalBytes) return unsatisfiable;
  return { kind: 'partial', start, end: totalBytes - 1 };
}
