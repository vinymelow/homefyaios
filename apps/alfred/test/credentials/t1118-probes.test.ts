/**
 * T-1118 (ADR-053): todo campo de Conexões é testável por uma chamada SÓ de leitura no processo que o usa, e as sondas falam com os serviços
 * FALSOS de rede (a mesma loja, Evolution, R2, Meta, provedor de vídeo e WinningHunter que a pilha de testes sobe), com
 * `CONNECTIONS_REQUIRED=1`: cada integração exige a credencial dela, como na produção. Sem a credencial, a sonda diz o que falta pelo nome que
 * o dono lê na tela, e nunca repete um valor (INV-008).
 */
import { CREDENTIAL_SLOTS, type CredentialReader } from '@homefy/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFakeEvolutionService } from '../../src/connectors/evolution/fake/service';
import { startFakeMetaService } from '../../src/connectors/meta/fake';
import { startFakeShopifyService } from '../../src/connectors/shopify/fake/service';
import { FAKE_R2_BUCKET, startFakeR2Service } from '../../src/connectors/storage/fake';
import { startFakeVideoService } from '../../src/connectors/video/fake';
import { startFakeWinningHunterService } from '../../src/connectors/winninghunter/fake';
import { AGENTS_PROBES } from '../../src/credentials/probes-agents';
import { API_PROBES } from '../../src/credentials/probes-api';
import { SCHEDULER_PROBES } from '../../src/credentials/probes';
import type { Probe } from '../../src/credentials/tester';
import { EXECUTOR_PROBES } from '../../src/executors/probes';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  GATE_ORIGIN,
  startFakeGoogleForTest,
} from '../access/fake-google';

const PROBES: Record<CredentialReader, Readonly<Record<string, Probe>>> = {
  api: API_PROBES,
  scheduler: SCHEDULER_PROBES,
  agents: AGENTS_PROBES,
  executor: EXECUTOR_PROBES,
};

describe('cada campo testável tem a sonda no processo que o usa (ADR-053)', () => {
  it('o catálogo e as sondas batem, processo a processo', () => {
    for (const reader of Object.keys(PROBES) as CredentialReader[]) {
      const promised = CREDENTIAL_SLOTS.filter((s) => s.testReader === reader)
        .map((s) => `${s.service}.${s.field}`)
        .sort();
      expect(Object.keys(PROBES[reader]).sort(), reader).toEqual(promised);
      for (const slot of CREDENTIAL_SLOTS.filter((s) => s.testReader === reader)) {
        expect(slot.readers as readonly string[], `${slot.service}.${slot.field}`).toContain(
          reader,
        );
      }
    }
  });

  it('todo serviço de Conexões tem um teste, menos o sinal de vida (mandar um ping já é o efeito, não uma leitura)', () => {
    const services = new Set(CREDENTIAL_SLOTS.map((s) => s.service));
    const tested = new Set(CREDENTIAL_SLOTS.filter((s) => s.testReader).map((s) => s.service));
    expect([...services].filter((s) => !tested.has(s))).toEqual(['healthchecks']);
  });
});

const R2_ACCOUNT = '0123456789abcdef0123456789abcdef';
let env: Record<string, string>;
const closers: (() => Promise<void>)[] = [];

beforeAll(async () => {
  const shop = await startFakeShopifyService({ port: 0 });
  const evolution = await startFakeEvolutionService({ port: 0 });
  const r2 = await startFakeR2Service({ bucket: FAKE_R2_BUCKET, port: 0 });
  const meta = await startFakeMetaService({ port: 0 });
  const video = await startFakeVideoService({ port: 0 });
  const wh = await startFakeWinningHunterService({ port: 0 });
  const google = await startFakeGoogleForTest();
  for (const s of [shop, evolution, r2, meta, video, wh, google.service]) {
    closers.push(() => s.close());
  }
  // O que o dono colou em Conexões (valores de mentira) e onde estão os serviços falsos.
  env = {
    ALFRED_ENV: 'local',
    NODE_ENV: 'test',
    CONNECTORS_MODE: 'fake',
    CONNECTIONS_REQUIRED: '1',
    DATABASE_URL: 'postgres://x:y@127.0.0.1:5432/z',
    SHOPIFY_FAKE_URL: shop.url,
    SHOPIFY_SHOP_DOMAIN: 'homefy.myshopify.com',
    SHOPIFY_TOKEN_READ: 'shpat_leitura_0123456789abcdef',
    SHOPIFY_TOKEN_WRITE: 'shpat_escrita_0123456789abcdef',
    EVOLUTION_FAKE_URL: evolution.url,
    EVOLUTION_URL: 'https://evolution.exemplo.com',
    EVOLUTION_INSTANCE: 'homefy',
    EVOLUTION_API_KEY_WRITE: 'evolution-chave-0123456789',
    OPERATOR_WHATSAPP: '+351912345678',
    R2_FAKE_URL: r2.url,
    R2_ENDPOINT: R2_ACCOUNT,
    R2_BUCKET: 'homefy-media',
    R2_ACCESS_KEY_WRITE: 'r2-escrita-0123456789',
    R2_SECRET_KEY_WRITE: 'r2-segredo-escrita-0123456789',
    R2_ACCESS_KEY_READ: 'r2-leitura-0123456789',
    R2_SECRET_KEY_READ: 'r2-segredo-leitura-0123456789',
    META_MCP_FAKE_URL: meta.url,
    META_MCP_TOKEN_READ: 'meta-leitura-0123456789abcdef',
    META_MCP_TOKEN_WRITE: 'meta-escrita-0123456789abcdef',
    META_AD_ACCOUNT_ID: 'act_1000000000001',
    VIDEO_FAKE_URL: video.url,
    KLING_API_KEY_WRITE: 'kling-acesso-0123456789',
    KLING_API_SECRET_WRITE: 'kling-segredo-0123456789',
    KLAVIYO_API_KEY_WRITE: 'pk_klaviyo_0123456789abcdef',
    ANTHROPIC_API_KEY: ['chave', 'anthropic', '0123456789abcdefghij'].join('-'),
    WINNINGHUNTER_FAKE_URL: wh.url,
    WINNINGHUNTER_API_KEY: 'wh-0123456789abcdefghijk',
    APIFY_TOKEN_READ: 'apify_api_0123456789abcdef',
    // M13 (ADR-056): o login Google do domínio do Jarvis, contra o Google falso.
    JARVIS_PUBLIC_ORIGIN: GATE_ORIGIN,
    GOOGLE_LOGIN_FAKE_URL: google.origin,
    GOOGLE_LOGIN_CLIENT_ID: CLIENT_ID,
    GOOGLE_LOGIN_CLIENT_SECRET: CLIENT_SECRET,
  };
});
afterAll(async () => {
  for (const close of closers) await close();
});

/** O ambiente que cada processo recebe: só os campos do cofre que ele lê (como o cofre entrega, INV-001), mais os endereços dos falsos. */
function envFor(reader: CredentialReader): Record<string, string> {
  const catalog = new Map(CREDENTIAL_SLOTS.map((s) => [s.envVar, s.readers as readonly string[]]));
  return Object.fromEntries(
    Object.entries(env).filter(([k]) => {
      const readers = catalog.get(k);
      return readers === undefined || readers.includes(reader);
    }),
  );
}

async function probe(
  reader: CredentialReader,
  slot: string,
  over: Record<string, string | undefined> = {},
) {
  const fn = PROBES[reader][slot];
  if (fn === undefined) throw new Error(`sem sonda: ${reader} ${slot}`);
  const merged = { ...envFor(reader), ...over };
  return fn(Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined)));
}

describe('as sondas contra os serviços falsos de rede (CONNECTIONS_REQUIRED=1)', () => {
  it('com tudo conectado, cada teste responde "deu certo" e a frase nunca repete um valor', async () => {
    for (const [reader, slots] of Object.entries(PROBES) as [
      CredentialReader,
      Readonly<Record<string, Probe>>,
    ][]) {
      for (const slot of Object.keys(slots)) {
        if (slot === 'ultravox.api_key' || slot === 'veo.api_key') continue; // Ultravox: m11-probes.test.ts; Veo: outro provedor ligado
        const result = await probe(reader, slot);
        expect(result, `${reader} ${slot}`).toMatchObject({ ok: true });
        for (const value of Object.values(env)) {
          if (value.length >= 16) expect(result.message).not.toContain(value);
        }
      }
    }
  });

  it('sem a credencial, o teste diz o que falta pelo nome da tela', async () => {
    expect(
      await probe('executor', 'shopify.token_write', { SHOPIFY_TOKEN_WRITE: undefined }),
    ).toEqual({ ok: false, message: 'Falta em Conexões: Shopify — token de escrita.' });
    expect(await probe('executor', 'evolution.api_key', { OPERATOR_WHATSAPP: undefined })).toEqual({
      ok: false,
      message: 'Falta em Conexões: WhatsApp — o seu número.',
    });
    expect(await probe('executor', 'r2.endpoint', { R2_BUCKET: undefined })).toEqual({
      ok: false,
      message: 'Falta em Conexões: Armazenamento (R2) — bucket.',
    });
    expect(
      await probe('scheduler', 'meta.ad_account_id', { META_AD_ACCOUNT_ID: undefined }),
    ).toEqual({ ok: false, message: 'Falta em Conexões: Meta Ads — conta de anúncios.' });
    expect(await probe('api', 'r2.access_key_read', { R2_SECRET_KEY_READ: undefined })).toEqual({
      ok: false,
      message: 'Falta em Conexões: Armazenamento (R2) — chave secreta de leitura.',
    });
    expect(await probe('agents', 'anthropic.api_key', { ANTHROPIC_API_KEY: undefined })).toEqual({
      ok: false,
      message: 'Falta em Conexões: Claude (agentes) — chave da API.',
    });
  });

  it('a chave recusada pela plataforma falsa vira "recusou", sem o valor', async () => {
    const klaviyo = await probe('executor', 'klaviyo.api_key', {
      KLAVIYO_API_KEY_WRITE: 'invalid-0123456789abcdef',
    });
    expect(klaviyo).toEqual({ ok: false, message: 'O Klaviyo recusou a chave.' });
    const anthropic = await probe('agents', 'anthropic.api_key', {
      ANTHROPIC_API_KEY: 'invalid-0123456789abcdefghij',
    });
    expect(anthropic).toEqual({ ok: false, message: 'A Anthropic recusou a chave.' });
  });

  it('o teste do vídeo sabe qual provedor está ligado (a Kling, aqui)', async () => {
    expect(await probe('executor', 'veo.api_key')).toMatchObject({
      ok: false,
      message: expect.stringContaining('outro provedor'),
    });
  });
});
