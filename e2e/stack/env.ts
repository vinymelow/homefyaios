/** Portas e variáveis da pilha de teste. Os padrões servem à máquina de quem desenvolve e ao CI. */
import { join } from 'node:path';
/**
 * `native` (padrão): processos Node + Postgres de Testcontainers. `compose`: as IMAGENS de produção em Docker Compose
 * (infra/compose.yml + compose.e2e.yml), a pilha que o CI promove (IMPLEMENTATION.md §15.4, passo 6).
 */
export const COMPOSE = process.env.E2E_STACK === 'compose';
export const COMPOSE_PROJECT = 'homefy-e2e';
export const POSTGRES_PORT = Number(process.env.E2E_POSTGRES_PORT ?? 55432);
export const JARVIS_PORT = Number(process.env.E2E_JARVIS_PORT ?? 3100);
export const ALFRED_PORT = Number(process.env.E2E_ALFRED_PORT ?? 3101);
/**
 * A Shopify FALSA de rede (ADR-037), a mesma loja para o agendador (que lê) e o executor (que lê e escreve). Nas duas pilhas ela
 * escuta em 127.0.0.1 desta porta; o teste a usa para conferir o que o executor escreveu (o registro das requisições) e para
 * editar um produto "como o dono no admin da loja".
 */
export const FAKE_SHOPIFY_PORT = Number(process.env.E2E_FAKE_SHOPIFY_PORT ?? 4110);
export const FAKE_SHOPIFY_URL = `http://127.0.0.1:${FAKE_SHOPIFY_PORT}`;
/**
 * A Evolution FALSA (o WhatsApp; ADR-039) e a Ultravox FALSA (a voz; ADR-040), uma só de cada para o api, o executor e o teste. O
 * teste fala direto com elas: lê o que o Alfred mandou ao WhatsApp, responde como o "celular do dono" e faz o papel do modelo de voz.
 */
export const FAKE_EVOLUTION_PORT = Number(process.env.E2E_FAKE_EVOLUTION_PORT ?? 4120);
export const FAKE_EVOLUTION_URL = `http://127.0.0.1:${FAKE_EVOLUTION_PORT}`;
export const FAKE_ULTRAVOX_PORT = Number(process.env.E2E_FAKE_ULTRAVOX_PORT ?? 4130);
export const FAKE_ULTRAVOX_URL = `http://127.0.0.1:${FAKE_ULTRAVOX_PORT}`;
/**
 * O provedor de vídeo FALSO (os protocolos da Kling e do Veo; ADR-041 ponto 14) e o R2 FALSO (o armazenamento dos vídeos), um só de cada
 * para o executor (que pede, baixa e guarda), o api (que só lê) e o teste. O teste fala direto com eles: confere o que o provedor cobrou,
 * muda o comportamento (`POST /__fake/config`, para injetar defeito) e confere o que ficou guardado.
 */
export const FAKE_VIDEO_PORT = Number(process.env.E2E_FAKE_VIDEO_PORT ?? 4140);
export const FAKE_VIDEO_URL = `http://127.0.0.1:${FAKE_VIDEO_PORT}`;
export const FAKE_R2_PORT = Number(process.env.E2E_FAKE_R2_PORT ?? 4150);
export const FAKE_R2_URL = `http://127.0.0.1:${FAKE_R2_PORT}`;
/**
 * O WinningHunter FALSO (ADR-044 §4), só de leitura: o `alfred-agents` busca por ele (o lote semanal de descoberta e o A2) e o teste troca o
 * catálogo (`POST /__fake/rows`), zera o crédito (`POST /__fake/credits`) e confere as buscas (`GET /__fake/state`).
 */
export const FAKE_WINNINGHUNTER_PORT = Number(process.env.E2E_FAKE_WINNINGHUNTER_PORT ?? 4160);
export const FAKE_WINNINGHUNTER_URL = `http://127.0.0.1:${FAKE_WINNINGHUNTER_PORT}`;
/**
 * A Meta FALSA (ADR-047 ponto 3), que fala o MCP: o `alfred-scheduler` ingere por ela (token de leitura) e o `alfred-executor` cria rascunhos
 * PAUSADOS (token de escrita). O teste semeia entidades e métricas (`POST /__fake/entities`, `/__fake/metrics`) e confere o que a plataforma
 * viu (`GET /__fake/state`).
 */
export const FAKE_META_PORT = Number(process.env.E2E_FAKE_META_PORT ?? 4170);
export const FAKE_META_URL = `http://127.0.0.1:${FAKE_META_PORT}`;
/** A conta de fábrica da Meta falsa (em dólar), a única que a pilha de teste liga. */
export const FAKE_META_ACCOUNT = 'act_1000000000001';
/**
 * A Meta das DMs FALSA (M15; T-1611): o executor (o X6) envia a resposta privada e a pública por ela com o adaptador de verdade; o teste
 * confere o que chegou (`GET /__fake/state`) e injeta recusa ou corpo fora do contrato (`POST /__fake/faults`).
 */
// 4191, não 4190: a 4190 está na lista de portas que o `fetch` recusa ("bad port", padrão Fetch).
export const FAKE_META_SOCIAL_PORT = Number(process.env.E2E_FAKE_META_SOCIAL_PORT ?? 4191);
export const FAKE_META_SOCIAL_URL = `http://127.0.0.1:${FAKE_META_SOCIAL_PORT}`;
/** A Página e a conta do Instagram de mentira (as mesmas de `infra/scripts/init-secrets.mjs`). */
export const META_SOCIAL_PAGE_ID = '100000000000001';
export const META_SOCIAL_IG_USER_ID = '17841400000000001';
/**
 * O Google FALSO do login do domínio do Jarvis (M13; ADR-056), só na pilha nativa: a API troca o código e busca as chaves nele, e o navegador é
 * redirecionado ao `/authorize` dele. O "app do Google Cloud" falso (client id e chave de teste, claramente falsos) é o que o `alfred-api` recebe.
 */
export const FAKE_GOOGLE_PORT = Number(process.env.E2E_FAKE_GOOGLE_PORT ?? 4180);
export const FAKE_GOOGLE_URL = `http://127.0.0.1:${FAKE_GOOGLE_PORT}`;
export const GOOGLE_CLIENT_ID = '1234567890-e2efakeclient.apps.googleusercontent.com';
export const GOOGLE_CLIENT_SECRET = 'e2e-fake-google-client-secret-not-real';
/**
 * O Jarvis no domínio (M13): o Caddy de teste (o MESMO `jarvis_gate_site` de produção, `infra/caddy/routes.caddy`) escuta nesta porta e leva a API e o
 * Jarvis da pilha. `*.localhost` resolve para o próprio computador no Chromium, e a passkey tem o RP ID `jarvis.localhost`, diferente do `localhost`.
 * `GATE_OFF_*` é o mesmo domínio SEM a credencial do Google (outra API, outro Caddy): prova o 503 de "sem credencial".
 */
export const GATE_SITE_PORT = Number(process.env.E2E_GATE_SITE_PORT ?? 3200);
export const JARVIS_PUBLIC_ORIGIN = `http://jarvis.localhost:${GATE_SITE_PORT}`;
export const GATE_OFF_SITE_PORT = Number(process.env.E2E_GATE_OFF_SITE_PORT ?? 3210);
export const GATE_OFF_ALFRED_PORT = Number(process.env.E2E_GATE_OFF_ALFRED_PORT ?? 3105);
export const JARVIS_OFF_ORIGIN = `http://jarvis-off.localhost:${GATE_OFF_SITE_PORT}`;
/** O navegador usa `localhost` (e não 127.0.0.1): é o que a passkey (RP ID `localhost`) e o cookie `Secure` aceitam. */
export const JARVIS_ORIGIN = `http://localhost:${JARVIS_PORT}`;
export const ALFRED_URL = `http://127.0.0.1:${ALFRED_PORT}`;
/** O Jarvis enxerga a Alfred através da "porta" (stack/gate.ts), que o teste corta e religa. */
export const GATE_PORT = Number(process.env.E2E_GATE_PORT ?? 3102);
export const GATE_CONTROL_PORT = Number(process.env.E2E_GATE_CONTROL_PORT ?? 3103);
/** A Alfred da pilha NOVA sem credencial (T-1118, `mz-m11-ui-only`): outra porta, outro banco, o mesmo Jarvis (pela porta do e2e). */
export const FRESH_ALFRED_PORT = Number(process.env.E2E_FRESH_ALFRED_PORT ?? 3104);
export const ALFRED_VIA_GATE = `http://127.0.0.1:${GATE_PORT}`;
/**
 * A loja que a Shopify FALSA apresenta (CONNECTORS_MODE=fake): é o `X-Shopify-Shop-Domain` que a Alfred aceita nos
 * webhooks de teste. Fixo de propósito: se o padrão do código mudar, o teste de webhook falha e avisa.
 */
export const FAKE_SHOP_DOMAIN = 'homefy-fixture.myshopify.com';
/** Estado compartilhado entre o setup e os testes (processos de teste herdam o ambiente do setup). */
export const ADMIN_DB_URL = (): string => required('E2E_ADMIN_DB_URL');
export const ROLE_DB_URL = (role: string): string => {
  const u = new URL(ADMIN_DB_URL());
  u.pathname = `/${required('E2E_DB_NAME')}`;
  u.username = role;
  u.password = `e2e-password-${role}`;
  return u.toString();
};

/**
 * O client secret com que a Alfred confere a assinatura dos webhooks da Shopify nesta execução. Na pilha nativa o setup
 * sorteia um por execução; no Compose é o que `init-secrets.mjs` gerou em api.env. Os testes o usam para assinar, como a
 * Shopify faria.
 */
export const SHOPIFY_CLIENT_SECRET = (): string => required('E2E_SHOPIFY_CLIENT_SECRET');

/**
 * O segredo com que a Alfred confere o webhook do WhatsApp (`X-Evolution-Secret`) nesta execução. Na pilha nativa o setup sorteia
 * um por execução; no Compose é o que `init-secrets.mjs` gerou em api.env. A Evolution falsa entrega com ele, e o teste o usa para
 * provar que um segredo errado é recusado sem gravar nada.
 */
export const EVOLUTION_WEBHOOK_SECRET = (): string => required('E2E_EVOLUTION_WEBHOOK_SECRET');

/**
 * O segredo do app da Meta (o api confere `X-Hub-Signature-256` com ele) e o token de verificação do webhook de comentários (M15). Na pilha
 * nativa o setup sorteia; no Compose são os do api.env. O teste assina os comentários com o segredo, como a Meta faria.
 */
export const META_SOCIAL_APP_SECRET = (): string => required('E2E_META_SOCIAL_APP_SECRET');
export const META_SOCIAL_VERIFY_TOKEN = (): string => required('E2E_META_SOCIAL_VERIFY_TOKEN');

/**
 * As chaves do cofre de credenciais desta execução (ADR-045; `VAULT_PUBLIC_KEY_*` no api, `VAULT_PRIVATE_KEY_*` no processo leitor). Na pilha
 * nativa o setup sorteia um par por leitor; no Compose são as que `init-secrets.mjs` gerou. O api só recebe a PÚBLICA; a privada fica aqui
 * para o teste provar que o texto cifrado no banco abre só com ela (nunca no front-end nem na rede).
 */
export const VAULT_READERS = ['executor', 'agents', 'scheduler', 'api'] as const;
export type VaultReader = (typeof VAULT_READERS)[number];
export const VAULT_PRIVATE_KEY = (reader: VaultReader): string =>
  required(`E2E_VAULT_PRIVATE_KEY_${reader.toUpperCase()}`);
const vaultPublicEnv = (): Record<string, string> =>
  Object.fromEntries(
    VAULT_READERS.flatMap((reader) => {
      const value = process.env[`E2E_VAULT_PUBLIC_KEY_${reader.toUpperCase()}`];
      return value ? [[`VAULT_PUBLIC_KEY_${reader.toUpperCase()}`, value]] : [];
    }),
  );

/**
 * Os recursos que os processos da Alfred leem (conhecimento, agentes e skills), numa cópia com a licença de uso comercial da Kling
 * confirmada (`infra/scripts/licensed-resources.mjs`): sem a licença o X5 recusa gerar, e o provedor falso de rede fala o protocolo da
 * Kling. Montada pelo setup de cada pilha (`e2e/stack/resources.ts`); o arquivo do repositório não é tocado.
 */
export const RESOURCES_DIR = (): string => required('E2E_RESOURCES_DIR');

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} não definida: o global-setup do Playwright não rodou`);
  return value;
}

/**
 * Ambiente do `alfred-api` e do CLI `alfred` (mesma configuração, para o segredo de sessão e a origem baterem: o
 * código de bootstrap é um HMAC desse segredo). `ALFRED_ENV=local` usa o segredo de desenvolvimento.
 */
export const apiEnv = (databaseUrl: string): Record<string, string> => ({
  NODE_ENV: 'development',
  ALFRED_ENV: 'local',
  LOG_LEVEL: 'info',
  CONNECTORS_MODE: 'fake',
  DATABASE_URL: databaseUrl,
  HOST: '127.0.0.1',
  PORT: String(ALFRED_PORT),
  ALFRED_PUBLIC_URL: ALFRED_URL,
  JARVIS_ORIGIN,
  WEBAUTHN_RP_ID: 'localhost',
  // O Jarvis no domínio, atrás do login Google (M13; ADR-056): a segunda origem da passkey e o Google FALSO (só com conectores falsos, INV-013).
  JARVIS_PUBLIC_ORIGIN,
  GOOGLE_LOGIN_CLIENT_ID: GOOGLE_CLIENT_ID,
  GOOGLE_LOGIN_CLIENT_SECRET: GOOGLE_CLIENT_SECRET,
  GOOGLE_LOGIN_FAKE_URL: FAKE_GOOGLE_URL,
  ALLOW_TEST_INJECTION: '1',
  SHOPIFY_CLIENT_SECRET: SHOPIFY_CLIENT_SECRET(),
  // O WhatsApp e a voz falsos (M4): o webhook que a Evolution falsa assina, a Ultravox falsa onde as chamadas nascem e o horário
  // silencioso desligado (o resultado do teste não pode depender da hora em que ele roda; só vale em ALFRED_ENV=local).
  EVOLUTION_WEBHOOK_SECRET: EVOLUTION_WEBHOOK_SECRET(),
  ULTRAVOX_FAKE_URL: FAKE_ULTRAVOX_URL,
  CHANNELS_QUIET_HOURS_OVERRIDE: 'off',
  // Os vídeos (M5): o api só LÊ o arquivo, pelo proxy do vídeo, no R2 falso (as chaves são as constantes da falsa).
  R2_ENDPOINT: FAKE_R2_URL,
  // As DMs (M15): o api confere o webhook de comentários; o token que ENVIA fica só no executor (cofre).
  META_SOCIAL_APP_SECRET: META_SOCIAL_APP_SECRET(),
  META_SOCIAL_VERIFY_TOKEN: META_SOCIAL_VERIFY_TOKEN(),
  META_SOCIAL_PAGE_ID,
  META_SOCIAL_IG_USER_ID,
  RESOURCES_DIR: RESOURCES_DIR(),
  // O cofre de credenciais (M7): só as chaves PÚBLICAS dos leitores; a API cifra e não consegue mais abrir. A exceção (M11; ADR-052): o par
  // da própria API, que só abre a chave da Ultravox; sem supervisor no teste, o vigia só avisa quando o cofre muda.
  ...vaultPublicEnv(),
  ...(process.env.E2E_VAULT_PRIVATE_KEY_API
    ? { VAULT_PRIVATE_KEY_API: process.env.E2E_VAULT_PRIVATE_KEY_API, VAULT_ON_CHANGE: 'log' }
    : {}),
});

/**
 * O atualizador FALSO (M11; ADR-051): a versão de partida e o arquivo de controle que o teste escreve (`{ available, unhealthy, failPhase }`)
 * para dizer qual versão está "publicada" e quais não ficam saudáveis. Nas duas pilhas o arquivo mora em `e2e/.run/updater/control.json`.
 */
export const FAKE_UPDATER_CURRENT = '2026.10.28.1';
export const UPDATER_DIR = join(import.meta.dirname, '..', '.run', 'updater');
export const UPDATER_CONTROL = join(UPDATER_DIR, 'control.json');
