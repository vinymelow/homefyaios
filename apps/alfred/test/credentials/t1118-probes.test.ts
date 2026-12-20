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
import {
  FAKE_READ_CLIENT_ID,
  FAKE_READ_CLIENT_SECRET,
  FAKE_WRITE_CLIENT_ID,
  FAKE_WRITE_CLIENT_SECRET,
} from '../../src/connectors/shopify/fake';
import {
  startFakeShopifyService,
  type FakeShopifyService,
} from '../../src/connectors/shopify/fake/service';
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
let shopService: FakeShopifyService;
const closers: (() => Promise<void>)[] = [];

beforeAll(async () => {
  const shop = await startFakeShopifyService({ port: 0 });
  shopService = shop;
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
    // M15 (ADR-073): a Página do comentário → direct (no modo falso, a Meta falsa em memória).
    META_PAGE_TOKEN_WRITE: 'meta-pagina-0123456789abcdefghijklmnop',
    META_PAGE_TOKEN_READ: 'meta-pagina-leitura-0123456789abcdefghij',
    META_PAGE_ID: '104000000000001',
    META_IG_USER_ID: '17841400000000001',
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
    ).toEqual({
      ok: false,
      message:
        'Falta em Conexões: Shopify (escrita) — Client ID; Shopify (escrita) — Client secret.',
    });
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

describe('ADR-058: "Testar conexão" da Shopify por Client ID + Client secret (troca na Shopify falsa de rede)', () => {
  const READ_PAIR = {
    SHOPIFY_TOKEN_READ: undefined,
    SHOPIFY_CLIENT_ID: FAKE_READ_CLIENT_ID,
    SHOPIFY_CLIENT_SECRET: FAKE_READ_CLIENT_SECRET,
  };
  const WRITE_PAIR = {
    SHOPIFY_TOKEN_WRITE: undefined,
    SHOPIFY_WRITE_CLIENT_ID: FAKE_WRITE_CLIENT_ID,
    SHOPIFY_CLIENT_SECRET_WRITE: FAKE_WRITE_CLIENT_SECRET,
  };

  it('leitura: troca o par por um token e faz a mesma leitura de loja e escopos', async () => {
    const before = shopService.server.stats.tokenGrants;
    for (const slot of ['shopify.client_id', 'shopify.client_secret', 'shopify.shop_domain']) {
      expect(await probe('scheduler', slot, READ_PAIR), slot).toEqual({
        ok: true,
        message: 'Conectada: homefy-fixture.myshopify.com, escopos de leitura conferidos.',
      });
    }
    expect(shopService.server.stats.tokenGrants).toBe(before + 3);
  });

  it('escrita: os dois apps pelo par; o de escrita só tem write_products', async () => {
    for (const slot of ['shopify.write_client_id', 'shopify.write_client_secret']) {
      expect(await probe('executor', slot, { ...READ_PAIR, ...WRITE_PAIR }), slot).toEqual({
        ok: true,
        message: 'Conectada: homefy-fixture.myshopify.com, o app de escrita só tem write_products.',
      });
    }
  });

  it('Client ID ou secret errado: a frase diz o que fazer e não repete o valor', async () => {
    const wrong = 'secret-errado-0123456789abcdef';
    const result = await probe('scheduler', 'shopify.client_secret', {
      ...READ_PAIR,
      SHOPIFY_CLIENT_SECRET: wrong,
    });
    expect(result).toEqual({
      ok: false,
      message: 'A Shopify recusou o Client ID ou o secret. Copie de novo do Dev Dashboard.',
    });
    expect(result.message).not.toContain(wrong);
  });

  it('app e loja em organizações diferentes', async () => {
    shopService.server.shopNotPermitted = true;
    try {
      expect(await probe('scheduler', 'shopify.client_id', READ_PAIR)).toEqual({
        ok: false,
        message:
          'Este app não pode gerar token para esta loja: o app e a loja precisam estar na mesma organização.',
      });
    } finally {
      shopService.server.shopNotPermitted = false;
    }
  });

  it('o app de leitura com escopo de escrita é recusado, com o escopo na frase', async () => {
    shopService.server.store.scopes.push('write_themes');
    try {
      expect(await probe('scheduler', 'shopify.client_id', READ_PAIR)).toEqual({
        ok: false,
        message:
          'O app de leitura tem escopo de escrita (write_themes). Crie um app só de leitura.',
      });
    } finally {
      shopService.server.store.scopes.pop();
    }
  });

  it('o mesmo app nos dois papéis: o executor nem tenta', async () => {
    const result = await probe('executor', 'shopify.write_client_id', {
      ...READ_PAIR,
      ...WRITE_PAIR,
      SHOPIFY_WRITE_CLIENT_ID: FAKE_READ_CLIENT_ID,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/mesmo Client ID/);
  });

  it('o app de escrita com escopo a mais (tema) é recusado', async () => {
    shopService.server.store.writeScopes.push('write_themes');
    try {
      expect(
        await probe('executor', 'shopify.write_client_secret', { ...READ_PAIR, ...WRITE_PAIR }),
      ).toEqual({
        ok: false,
        message:
          'O app de escrita tem escopo além de write_products (write_themes). Crie um app só com write_products.',
      });
    } finally {
      shopService.server.store.writeScopes.pop();
    }
  });

  it('a Shopify fora do ar na troca: pede para tentar de novo', async () => {
    shopService.server.tokenFaults.push(
      ...Array.from({ length: 5 }, () => ({ kind: 'http' as const, status: 503 })),
    );
    const result = await probe('scheduler', 'shopify.client_id', READ_PAIR);
    shopService.server.tokenFaults.length = 0;
    expect(result).toEqual({
      ok: false,
      message: 'A Shopify não respondeu. Tente de novo em alguns minutos.',
    });
  }, 60_000);
});
