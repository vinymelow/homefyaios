/** A configuração do `alfred-updater` (M11; ADR-051): sem credencial de plataforma, só o GHCR, e o modo falso só em teste e local. */
import { describe, expect, it } from 'vitest';
import { ConfigError, loadUpdaterConfig } from '../../src/config';

const base = {
  DATABASE_URL: 'postgres://updater_rw:x@postgres:5432/homefy',
  NODE_ENV: 'production',
  ALFRED_ENV: 'production',
  UPDATER_IMAGE_REPO: 'ghcr.io/vinymelow',
};
const problems = (env: Record<string, string>): readonly string[] => {
  try {
    loadUpdaterConfig(env);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
};

describe('loadUpdaterConfig', () => {
  it('produção: docker, /opt/homefy, canal stable, prazos padrão', () => {
    expect(loadUpdaterConfig(base)).toMatchObject({
      mode: 'docker',
      homefyDir: '/opt/homefy',
      channel: 'stable',
      composeProject: 'homefy',
      requestTtlMinutes: 15,
      healthTimeoutSeconds: 180,
      backupEveryHours: 24,
    });
  });

  it('recusa qualquer credencial de plataforma ou chave do cofre', () => {
    for (const name of [
      'SHOPIFY_TOKEN_READ',
      'META_MCP_TOKEN_READ',
      'ANTHROPIC_API_KEY',
      'APIFY_TOKEN_READ',
      'VAULT_PRIVATE_KEY_EXECUTOR',
    ]) {
      expect(problems({ ...base, [name]: 'x'.repeat(30) }).join(' '), name).toContain(name);
    }
  });

  it('só imagens do GHCR', () => {
    expect(problems({ ...base, UPDATER_IMAGE_REPO: 'docker.io/alguem' })[0]).toContain('GHCR');
    expect(problems({ ...base, UPDATER_IMAGE_REPO: 'ghcr.io/Maiuscula' })[0]).toContain('GHCR');
  });

  it('modo falso só em local e teste (INV-013)', () => {
    expect(problems({ ...base, UPDATER_MODE: 'fake' })[0]).toContain('UPDATER_MODE=fake');
    expect(
      loadUpdaterConfig({ ...base, ALFRED_ENV: 'local', NODE_ENV: 'test', UPDATER_MODE: 'fake' })
        .mode,
    ).toBe('fake');
  });

  it('pasta da instalação: caminho absoluto simples', () => {
    expect(problems({ ...base, HOMEFY_DIR: 'relativa' })[0]).toContain('HOMEFY_DIR');
    expect(problems({ ...base, HOMEFY_DIR: '/opt/../etc' })[0]).toContain('HOMEFY_DIR');
  });
});
