/**
 * O cofre de credenciais (ADR-045; M7): o catálogo é fechado, credencial de ESCRITA só tem o executor como leitor (INV-001), e nenhum
 * esquema de resposta nem payload de evento tem campo para o VALOR do segredo (INV-008).
 */
import { describe, expect, it } from 'vitest';
import {
  API_READABLE_SLOTS,
  CREDENTIAL_READERS,
  CREDENTIAL_SLOTS,
  CredentialRevokeResponse,
  CredentialSetRequest,
  CredentialSetResponse,
  CredentialsResponse,
  CredentialState,
  EVENTS,
  findCredentialSlot,
} from '../src';

describe('catálogo de credenciais', () => {
  it('não repete serviço e campo, e o nome da variável de reserva é único', () => {
    const keys = CREDENTIAL_SLOTS.map((s) => `${s.service}.${s.field}`);
    expect(new Set(keys).size).toBe(keys.length);
    const envs = CREDENTIAL_SLOTS.map((s) => s.envVar);
    expect(new Set(envs).size).toBe(envs.length);
  });

  it('INV-001: credencial de escrita só tem o executor como leitor, e o nome da variável termina em _WRITE', () => {
    const writes = CREDENTIAL_SLOTS.filter((s) => s.write);
    expect(writes.length).toBeGreaterThan(0);
    for (const slot of writes) {
      expect(slot.readers, slot.label).toEqual(['executor']);
      expect(slot.envVar, slot.label).toMatch(/_WRITE$/);
    }
    // e o contrário: a variável que termina em _WRITE é sempre de escrita
    for (const slot of CREDENTIAL_SLOTS.filter((s) => /_WRITE$/.test(s.envVar))) {
      expect(slot.write, slot.label).toBe(true);
    }
  });

  it('ADR-052: a API só decifra os campos da lista fechada, nenhum de escrita; o navegador nenhum', () => {
    const apiReads = CREDENTIAL_SLOTS.filter((s) =>
      (s.readers as readonly string[]).includes('api'),
    ).map((s) => `${s.service}.${s.field}`);
    expect(apiReads).toEqual([...API_READABLE_SLOTS]);
    expect(apiReads).toEqual(['ultravox.api_key']);
    for (const name of API_READABLE_SLOTS) {
      const [service, field] = name.split('.') as [string, string];
      const slot = findCredentialSlot(service, field);
      expect(slot?.write).toBe(false);
      expect(slot?.readers).toEqual(['api']);
    }
    expect(CREDENTIAL_READERS).not.toContain('browser');
    for (const slot of CREDENTIAL_SLOTS) {
      expect(slot.readers.length).toBeGreaterThan(0);
      for (const reader of slot.readers) expect(CREDENTIAL_READERS).toContain(reader);
    }
  });

  it('M11 (T-1116): Ultravox e Apify no cofre, só de leitura e com "testar conexão"', () => {
    expect(findCredentialSlot('ultravox', 'api_key')).toMatchObject({
      write: false,
      readers: ['api'],
      testReader: 'api',
      envVar: 'ULTRAVOX_API_KEY',
    });
    expect(findCredentialSlot('apify', 'token_read')).toMatchObject({
      write: false,
      readers: ['agents'],
      testReader: 'agents',
      envVar: 'APIFY_TOKEN_READ',
    });
  });

  it('acha um campo do catálogo e recusa o que não é dele', () => {
    expect(findCredentialSlot('shopify', 'token_write')?.write).toBe(true);
    expect(findCredentialSlot('shopify', 'nao_existe')).toBeNull();
    expect(findCredentialSlot('tiktok', 'token_write')).toBeNull();
  });
});

describe('INV-008: o valor do segredo nunca volta', () => {
  const noValueKey = (shape: Record<string, unknown>): void => {
    for (const forbidden of ['value', 'secret', 'token', 'apiKey', 'ciphertext', 'plaintext']) {
      expect(Object.keys(shape), forbidden).not.toContain(forbidden);
    }
  };

  it('nenhuma resposta tem campo para o valor', () => {
    noValueKey(CredentialState.shape);
    noValueKey(CredentialsResponse.shape);
    noValueKey(CredentialSetResponse.shape);
    noValueKey(CredentialRevokeResponse.shape);
  });

  it('nenhum payload de evento credential.* tem campo para o valor', () => {
    for (const type of [
      'credential.connected',
      'credential.rotated',
      'credential.revoked',
      'credential.tested',
    ] as const) {
      const shape = (EVENTS[type].payload as unknown as { shape: Record<string, unknown> }).shape;
      noValueKey(shape);
      expect(EVENTS[type].subjects).toEqual(['credential']);
    }
  });

  it('os eventos recusam um campo a mais (o valor não passa escondido)', () => {
    const connected = EVENTS['credential.connected'];
    expect(
      connected.payload.safeParse({
        service: 'shopify',
        field: 'token_read',
        version: 1,
        last4: 'a1b2',
        value: 'shpat_segredo',
      }).success,
    ).toBe(false);
  });

  it('o pedido de gravação aceita só o valor, com tamanho razoável', () => {
    expect(CredentialSetRequest.safeParse({ value: 'shpat_0123456789' }).success).toBe(true);
    expect(CredentialSetRequest.safeParse({ value: 'curto' }).success).toBe(false);
    expect(CredentialSetRequest.safeParse({ value: 'x'.repeat(4097) }).success).toBe(false);
    expect(CredentialSetRequest.safeParse({ value: 'shpat_0123456789', extra: 1 }).success).toBe(
      false,
    );
  });
});
