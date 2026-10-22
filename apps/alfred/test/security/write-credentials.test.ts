/**
 * INV-001 — Agentes com LLM (e qualquer processo que não seja o executor) nunca recebem credenciais de escrita.
 * No banco, a regra é imposta pela matriz de papéis (packages/db/test/roles.test.ts). Aqui, nos processos:
 *  1. o processo recusa subir se enxergar uma variável `*_WRITE`;
 *  2. nenhum código fora do executor sequer menciona uma variável `*_WRITE` (teste de arquitetura).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadApiConfig } from '../../src/config';
import { findWriteCredentials } from '../../src/security/write-credentials';

const DB = 'postgres://api_rw:senha@db:5432/homefy';
const SRC = fileURLToPath(new URL('../../src', import.meta.url));

describe('findWriteCredentials', () => {
  it('acha todas as credenciais de escrita do projeto, pelo nome, e só as preenchidas', () => {
    const env = {
      SHOPIFY_TOKEN_WRITE: 'a',
      META_MCP_TOKEN_WRITE: 'b',
      TIKTOK_MCP_TOKEN_WRITE: 'c',
      KLAVIYO_MCP_TOKEN_WRITE: 'd',
      EVOLUTION_API_KEY_WRITE: 'e',
      KLING_API_KEY_WRITE: 'f',
      VEO_API_KEY_WRITE: 'g',
      R2_KEY_WRITE: 'h',
      shopify_token_write: 'minúsculas também',
      VAULT_PRIVATE_KEY_EXECUTOR: 'abre as de escrita do cofre',
      VAULT_PRIVATE_KEY_AGENTS: 'a dos agentes só abre leitura',
      SHOPIFY_TOKEN_READ: 'leitura é permitida',
      META_MCP_TOKEN_READ: 'idem',
      EMPTY_TOKEN_WRITE: '   ',
      UNSET_TOKEN_WRITE: undefined,
      WRITER_NAME: 'não termina em _WRITE',
    };
    expect(findWriteCredentials(env)).toEqual([
      'EVOLUTION_API_KEY_WRITE',
      'KLAVIYO_MCP_TOKEN_WRITE',
      'KLING_API_KEY_WRITE',
      'META_MCP_TOKEN_WRITE',
      'R2_KEY_WRITE',
      'SHOPIFY_TOKEN_WRITE',
      'TIKTOK_MCP_TOKEN_WRITE',
      'VAULT_PRIVATE_KEY_EXECUTOR',
      'VEO_API_KEY_WRITE',
      'shopify_token_write',
    ]);
  });
});

describe('o alfred-api não sobe com credencial de escrita', () => {
  it('uma variável *_WRITE derruba a configuração e a mensagem diz qual (sem o valor)', () => {
    expect(() =>
      loadApiConfig({ DATABASE_URL: DB, SHOPIFY_TOKEN_WRITE: 'shpat_VALOR-SECRETO' }),
    ).toThrow(/credencial de escrita no ambiente do alfred-api \(INV-001\): SHOPIFY_TOKEN_WRITE/);
    try {
      loadApiConfig({ DATABASE_URL: DB, SHOPIFY_TOKEN_WRITE: 'shpat_VALOR-SECRETO' });
    } catch (error) {
      expect(String(error)).not.toContain('VALOR-SECRETO');
    }
  });

  it('credenciais de leitura continuam permitidas', () => {
    expect(() =>
      loadApiConfig({ DATABASE_URL: DB, SHOPIFY_TOKEN_READ: 'x', META_MCP_TOKEN_READ: 'y' }),
    ).not.toThrow();
  });
});

/** Quem pode falar de variáveis de escrita: o executor (quando existir) e o próprio detector. */
const ALLOWED = new Set(
  [
    'security/write-credentials.ts',
    'lib/redact.ts', // a redação de logs cita o PADRÃO de nome (`*_WRITE`) para esconder o valor
    'main.executor.ts',
  ].map((p) => p.split('/').join(sep)),
);
const NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_WRITE\b/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

describe('arquitetura: só o executor conhece variáveis de escrita', () => {
  it('nenhum arquivo fora de executors/ menciona uma variável *_WRITE', () => {
    const offenders = sourceFiles(SRC)
      .map((file) => relative(SRC, file))
      .filter((file) => !file.startsWith(`executors${sep}`) && !ALLOWED.has(file))
      .filter((file) => NAME.test(readFileSync(join(SRC, file), 'utf8')));

    expect(offenders).toEqual([]);
  });

  it('o detector da arquitetura funciona: pega um nome *_WRITE num texto', () => {
    expect(NAME.test('const t = process.env.SHOPIFY_TOKEN_WRITE;')).toBe(true);
    expect(NAME.test('const t = process.env.SHOPIFY_TOKEN_READ;')).toBe(false);
  });
});
