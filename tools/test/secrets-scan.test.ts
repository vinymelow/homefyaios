import { describe, expect, it } from 'vitest';
import { errorsOf } from '../lib/problems';
import { checkSecrets } from '../lib/secrets-scan';
import { REPO_ROOT, tempRepo } from './helpers';

// Os segredos de teste são montados por concatenação: este arquivo não pode conter um literal que o próprio
// scanner acusaria.
const AWS = 'AKIA' + 'IOSFODNN7EXAMPLE';
const PEM = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
const SHOPIFY = 'shp' + 'at_' + 'a1b2c3d4'.repeat(4);
const ANTHROPIC = 'sk-' + 'ant-' + 'api03-' + 'Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0';

const messages = (files: Record<string, string>): string =>
  errorsOf(checkSecrets(tempRepo(files)))
    .map((p) => p.message)
    .join('\n');

describe('INV-008 — nenhum segredo no repositório', () => {
  it('o repositório real não contém segredos', () => {
    expect(errorsOf(checkSecrets(REPO_ROOT)).map((p) => p.message)).toEqual([]);
  });

  it.each([
    ['chave de acesso da AWS', AWS, 'aws-access-key'],
    ['bloco de chave privada', PEM, 'private-key-block'],
    ['token da Shopify', SHOPIFY, 'shopify-token'],
    ['chave da Anthropic', ANTHROPIC, 'anthropic-key'],
    [
      'credencial fixa no código',
      `const password = "${'Qw8Er7Ty6Ui5Op4As3Df2Gh1'}";`,
      'hardcoded-credential',
    ],
  ])('detecta %s', (_nome, conteudo, id) => {
    const out = messages({ 'src/x.ts': `linha anterior\n${conteudo}\n` });
    expect(out).toContain(id);
    expect(out).toContain('src/x.ts:2');
  });

  it('ignora placeholders e valores sem variedade', () => {
    expect(
      messages({
        'a.md': 'API_KEY="your-api-key-goes-here-please"\ntoken = "xxxxxxxxxxxxxxxxxxxxxxxxxxxx"',
        'b.env.md': 'password: "<insira-a-senha-aqui-por-favor-ok>"',
      }),
    ).toBe('');
  });

  it('proíbe arquivos de segredo em texto puro, mas permite .env.example e *.enc', () => {
    const out = messages({
      '.env': 'A=1',
      'apps/alfred/.env.production': 'A=1',
      'infra/secrets/api.env': 'A=1',
      'chave.pem': 'x',
      '.env.example': 'A=',
      'infra/secrets/api.enc': 'criptografado',
    });
    expect(out).toContain('.env: arquivo de segredo');
    expect(out).toContain('apps/alfred/.env.production');
    expect(out).toContain('infra/secrets/api.env');
    expect(out).toContain('chave.pem');
    expect(out).not.toContain('.env.example');
    expect(out).not.toContain('api.enc');
  });

  it('respeita a lista de exceções revisadas', () => {
    expect(
      messages({
        'fixtures/falso.ts': AWS,
        'tools/secrets-allowlist.json': JSON.stringify({ paths: ['^fixtures/'] }),
      }),
    ).toBe('');
  });

  it('não lê arquivos binários nem o lockfile', () => {
    expect(messages({ 'logo.png': AWS, 'pnpm-lock.yaml': AWS })).toBe('');
  });
});
