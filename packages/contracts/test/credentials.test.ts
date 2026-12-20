/**
 * O cofre de credenciais (ADR-045; M7): o catálogo é fechado, credencial de ESCRITA só tem o executor como leitor (INV-001), e nenhum
 * esquema de resposta nem payload de evento tem campo para o VALOR do segredo (INV-008).
 */
import { describe, expect, it } from 'vitest';
import {
  API_READABLE_SLOTS,
  CREDENTIAL_READERS,
  CREDENTIAL_SERVICE_GUIDES,
  CREDENTIAL_SLOTS,
  CredentialRevokeResponse,
  CredentialSetRequest,
  CredentialSetResponse,
  CredentialsResponse,
  CredentialState,
  EVENTS,
  findCredentialSlot,
  validateCredentialValue,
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

  it('ADR-052 e ADR-053: a API só decifra os campos da lista fechada, nenhum de escrita; o navegador nenhum', () => {
    const apiReads = CREDENTIAL_SLOTS.filter((s) =>
      (s.readers as readonly string[]).includes('api'),
    )
      .map((s) => `${s.service}.${s.field}`)
      .sort();
    expect(apiReads).toEqual([...API_READABLE_SLOTS].sort());
    expect(apiReads).toEqual([
      'evolution.owner_number',
      'google_login.client_id',
      'google_login.client_secret',
      'meta_social.app_secret',
      'meta_social.ig_user_id',
      'meta_social.page_id',
      'meta_social.verify_token',
      'r2.access_key_read',
      'r2.bucket',
      'r2.endpoint',
      'r2.secret_key_read',
      'shopify.client_secret',
      'shopify.shop_domain',
      'ultravox.api_key',
      'ultravox.voice',
    ]);
    for (const name of API_READABLE_SLOTS) {
      const [service, field] = name.split('.') as [string, string];
      const slot = findCredentialSlot(service, field);
      expect(slot?.write, name).toBe(false);
      expect(slot?.envVar, name).not.toMatch(/_WRITE$/);
    }
    expect(CREDENTIAL_READERS).not.toContain('browser');
    for (const slot of CREDENTIAL_SLOTS) {
      expect(slot.readers.length).toBeGreaterThan(0);
      for (const reader of slot.readers) expect(CREDENTIAL_READERS).toContain(reader);
    }
  });

  it('ADR-058: a Shopify por Client ID + Client secret, dois apps, nenhum campo para os agentes nem para o token obtido', () => {
    const shopify = CREDENTIAL_SLOTS.filter((s) => s.service === 'shopify');
    expect(shopify.map((s) => s.field)).toEqual([
      'shop_domain',
      'client_id',
      'client_secret',
      'token_read',
      'write_client_id',
      'write_client_secret',
      'token_write',
    ]);
    // INV-001: quem roda um modelo de linguagem não recebe credencial NENHUMA da loja.
    for (const slot of shopify) {
      expect(slot.readers as readonly string[], slot.field).not.toContain('agents');
      expect(slot.group, slot.field).toBeDefined();
    }
    expect(findCredentialSlot('shopify', 'client_secret')).toMatchObject({
      readers: ['api', 'scheduler', 'executor'],
      write: false,
      envVar: 'SHOPIFY_CLIENT_SECRET',
    });
    expect(findCredentialSlot('shopify', 'client_id')).toMatchObject({
      readers: ['scheduler', 'executor'],
      write: false,
      secret: false,
      envVar: 'SHOPIFY_CLIENT_ID',
    });
    expect(findCredentialSlot('shopify', 'write_client_id')).toMatchObject({
      readers: ['executor'],
      write: false,
      secret: false,
      envVar: 'SHOPIFY_WRITE_CLIENT_ID',
    });
    expect(findCredentialSlot('shopify', 'write_client_secret')).toMatchObject({
      readers: ['executor'],
      write: true,
      envVar: 'SHOPIFY_CLIENT_SECRET_WRITE',
    });
    // INV-008: o token obtido na troca vive só na memória do processo; o cofre não tem onde guardá-lo.
    expect(shopify.map((s) => s.field)).not.toContain('access_token');
    // A API continua abrindo, da Shopify, só o que confere os webhooks.
    expect(API_READABLE_SLOTS.filter((s) => s.startsWith('shopify.'))).toEqual([
      'shopify.shop_domain',
      'shopify.client_secret',
    ]);
  });

  it('ADR-058: o guia e os textos da Shopify dizem dois apps, os escopos exatos e os dois modos; nada de "mesma app"', () => {
    const guide = CREDENTIAL_SERVICE_GUIDES.shopify;
    const text = [guide?.title, ...(guide?.lines ?? [])].join('\n');
    expect(text).toMatch(/DOIS apps/);
    for (const scope of ['read_products', 'read_inventory', 'read_orders', 'read_themes']) {
      expect(text).toContain(scope);
    }
    expect(text).toMatch(/só write_products/);
    expect(text).toMatch(/Dev Dashboard → o app → Configurações/);
    expect(text).toMatch(/Configurações → Domínios/);
    expect(text).toMatch(/Client ID \+ Client secret \(app novo\) OU o token fixo \(app antigo\)/);
    expect(text).toMatch(/write_themes não serve/);
    for (const line of guide?.lines ?? []) expect(line.length).toBeLessThanOrEqual(110);
    const helps = CREDENTIAL_SLOTS.filter((s) => s.service === 'shopify')
      .map((s) => `${s.label} ${s.help}`)
      .join('\n');
    expect(helps).not.toMatch(/mesm[ao] app/i);
    expect(findCredentialSlot('shopify', 'token_write')?.help).toMatch(/outro app/);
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

  it('ADR-053: o que o terminal pedia agora está no catálogo, com formato conferido na gravação', () => {
    for (const [name, envVar] of [
      ['shopify.shop_domain', 'SHOPIFY_SHOP_DOMAIN'],
      ['shopify.client_secret', 'SHOPIFY_CLIENT_SECRET'],
      ['evolution.url', 'EVOLUTION_URL'],
      ['evolution.instance', 'EVOLUTION_INSTANCE'],
      ['evolution.owner_number', 'OPERATOR_WHATSAPP'],
      ['r2.endpoint', 'R2_ENDPOINT'],
      ['r2.bucket', 'R2_BUCKET'],
      ['r2.access_key_read', 'R2_ACCESS_KEY_READ'],
      ['r2.secret_key_read', 'R2_SECRET_KEY_READ'],
      ['meta.ad_account_id', 'META_AD_ACCOUNT_ID'],
      ['healthchecks.ping_url', 'HEALTHCHECKS_PING_URL'],
    ] as const) {
      const [service, field] = name.split('.') as [string, string];
      expect(findCredentialSlot(service, field)?.envVar, name).toBe(envVar);
    }
    // O R2 tem dois pares: escrita só no executor, leitura só na API (INV-001).
    expect(findCredentialSlot('r2', 'access_key')?.readers).toEqual(['executor']);
    expect(findCredentialSlot('r2', 'access_key_read')?.readers).toEqual(['api']);
    // Configuração não é segredo: a tela mostra texto e exemplo, e o exemplo passa no próprio formato.
    for (const slot of CREDENTIAL_SLOTS.filter((s) => s.secret === false)) {
      expect(slot.example, `${slot.service}.${slot.field}`).toBeDefined();
      expect(validateCredentialValue(slot, slot.example as string), slot.field).toBeNull();
    }
  });

  it('validateCredentialValue: tamanho, espaços e formato; a frase nunca repete o valor (INV-008)', () => {
    const domain = findCredentialSlot('shopify', 'shop_domain');
    const number = findCredentialSlot('evolution', 'owner_number');
    const secret = findCredentialSlot('shopify', 'client_secret');
    if (!domain || !number || !secret) throw new Error('catálogo incompleto');
    expect(validateCredentialValue(domain, 'homefy.myshopify.com')).toBeNull();
    expect(validateCredentialValue(domain, 'minha-loja-de-verdade.com.br')).toBe(
      'O formato não confere (exemplo: homefy.myshopify.com).',
    );
    expect(validateCredentialValue(domain, ' homefy.myshopify.com')).toBe(
      'Tire os espaços do começo e do fim.',
    );
    expect(validateCredentialValue(number, '+351912345678')).toBeNull();
    expect(validateCredentialValue(number, '00351912345678')).toMatch(/formato/);
    expect(validateCredentialValue(secret, 'curto')).toBe('Precisa de pelo menos 16 caracteres.');
    const problem = validateCredentialValue(domain, 'segredo-que-nao-volta.example');
    expect(problem).not.toContain('segredo-que-nao-volta');
    expect(
      validateCredentialValue(findCredentialSlot('r2', 'endpoint') as never, 'f'.repeat(32)),
    ).toBeNull();
    expect(
      validateCredentialValue(findCredentialSlot('evolution', 'instance') as never, 'homefy'),
    ).toBeNull();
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
    // O tamanho mínimo é do campo (validateCredentialValue, ADR-053): uma instância "homefy" tem 6 caracteres.
    expect(CredentialSetRequest.safeParse({ value: 'homefy' }).success).toBe(true);
    expect(CredentialSetRequest.safeParse({ value: '' }).success).toBe(false);
    expect(CredentialSetRequest.safeParse({ value: 'x'.repeat(4097) }).success).toBe(false);
    expect(CredentialSetRequest.safeParse({ value: 'shpat_0123456789', extra: 1 }).success).toBe(
      false,
    );
  });
});
