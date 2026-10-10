/**
 * Redação de segredos nos logs (INV-008, IMPLEMENTATION.md §16.3).
 *
 * Três camadas, da mais precisa para a mais ampla, todas aplicadas à linha JÁ serializada do logger (assim
 * cobre campos de qualquer profundidade, erros, serializadores e objetos de bibliotecas):
 *  1. por NOME do campo: `authorization`, `cookie`, `set-cookie`, `apikey`, `x-api-key`, `password`, corpos de
 *     webhook e QUALQUER campo terminado em `token`, `secret` ou `key` (sem distinguir maiúsculas, `_` e `-`, e
 *     ignorando um sufixo de escopo `read`/`write`: `SHOPIFY_TOKEN_WRITE` também é segredo);
 *  2. por PADRÃO no texto: `Bearer …`, parâmetros sensíveis de URL e senha dentro de string de conexão;
 *  3. por VALOR conhecido: segredos de configuração (a senha do banco, o segredo de sessão) removidos de onde
 *     quer que apareçam, mesmo dentro de uma mensagem de erro.
 * Preferimos redigir demais a vazar: um campo chamado `monkey` também some. Para registrar um identificador
 * que termina em "key" (ex.: chave de idempotência), use outro nome de campo.
 */
export const REDACTED = '[REDACTED]';

/** Nomes (normalizados: minúsculas, sem `-`, `_` ou espaço) redigidos por inteiro. */
const SENSITIVE_NAMES = new Set([
  'authorization',
  'proxyauthorization',
  'cookie',
  'cookies',
  'setcookie',
  'password',
  'passwd',
  'passphrase',
  'rawbody',
  'webhookbody',
]);
const SENSITIVE_SUFFIXES = ['token', 'secret', 'key'] as const;

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[-_\s]/g, '');

/**
 * As variáveis de ambiente do projeto separam o escopo no fim do nome (`SHOPIFY_TOKEN_WRITE`, `R2_KEY_WRITE`,
 * `META_MCP_TOKEN_READ`); o sufixo `read`/`write` não pode esconder um segredo.
 */
const SCOPE_SUFFIX = /(read|write)$/;

export function isSensitiveKey(key: string): boolean {
  const k = normalizeKey(key);
  if (SENSITIVE_NAMES.has(k)) return true;
  const base = k.replace(SCOPE_SUFFIX, '');
  return SENSITIVE_SUFFIXES.some((suffix) => k.endsWith(suffix) || base.endsWith(suffix));
}

const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const URL_SECRET_PARAM =
  /([?&][a-z0-9_.-]*(?:token|secret|key|signature|password|code)[a-z0-9_.-]*=)[^&#\s"'<>]+/gi;
const CONNECTION_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^:/?#\s@]+:)[^@\s/]+@/gi;

export interface Scrubber {
  /** Remove segredos conhecidos e padrões sensíveis de um texto. */
  text(value: string): string;
  /** Aplica `text` a todo valor-texto e redige por inteiro os campos de nome sensível. */
  value(value: unknown): unknown;
}

/**
 * @param secrets segredos de configuração (valores). Os muito curtos são ignorados: trocar "ab" em todo texto
 * estragaria os logs sem proteger nada.
 */
export function createScrubber(secrets: readonly string[] = []): Scrubber {
  const known = [...new Set(secrets.filter((s) => s.length >= 8))].sort(
    (a, b) => b.length - a.length,
  );

  const text = (input: string): string => {
    let out = input;
    for (const secret of known) out = out.split(secret).join(REDACTED);
    return out
      .replace(BEARER, `$1 ${REDACTED}`)
      .replace(URL_SECRET_PARAM, `$1${REDACTED}`)
      .replace(CONNECTION_PASSWORD, `$1${REDACTED}@`);
  };

  const MAX_DEPTH = 24;
  const value = (input: unknown, depth = 0): unknown => {
    if (typeof input === 'string') return text(input);
    if (input === null || typeof input !== 'object') return input;
    if (depth >= MAX_DEPTH) return REDACTED;
    if (Array.isArray(input)) return input.map((item) => value(item, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(input)) {
      out[key] = isSensitiveKey(key) ? REDACTED : value(v, depth + 1);
    }
    return out;
  };

  return { text, value: (input) => value(input) };
}

/** Qualquer coisa com `write(texto)`, como `process.stdout` ou o destino do pino. */
export interface LineSink {
  write(chunk: string): unknown;
}

/**
 * Destino do pino que redige cada linha antes de escrever. Linha que não for JSON (não deveria ocorrer) passa
 * pelo filtro de texto em vez de ser descartada, para não perder o aviso.
 */
export function redactingSink(sink: LineSink, scrubber: Scrubber): LineSink {
  return {
    write(line: string): void {
      let out: string;
      try {
        out = `${JSON.stringify(scrubber.value(JSON.parse(line)))}\n`;
      } catch {
        out = scrubber.text(line);
      }
      sink.write(out);
    },
  };
}
