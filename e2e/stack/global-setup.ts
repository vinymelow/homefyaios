/**
 * Sobe a pilha escolhida por `E2E_STACK` e devolve o desligamento (IMPLEMENTATION.md §15.1 e §15.4):
 *   native   (padrão)  processos Node + Postgres 17 de Testcontainers; rápida, serve ao dia a dia;
 *   compose            as IMAGENS de produção em Docker Compose; é a que o CI promove.
 * Os mesmos testes rodam nas duas.
 */
import { rmSync } from 'node:fs';
import { composeDown, composeUp } from './compose';
import { COMPOSE } from './env';
import { setupNative } from './native';
import { RUN_DIR } from './processes';

export default async function globalSetup(): Promise<() => Promise<void>> {
  if (!COMPOSE) return setupNative();

  rmSync(RUN_DIR, { recursive: true, force: true });
  const { adminUrl, dbName, shopifyClientSecret, evolutionWebhookSecret, metaSocial, vault } =
    composeUp();
  process.env.E2E_ADMIN_DB_URL = adminUrl;
  process.env.E2E_DB_NAME = dbName;
  process.env.E2E_SHOPIFY_CLIENT_SECRET = shopifyClientSecret;
  process.env.E2E_EVOLUTION_WEBHOOK_SECRET = evolutionWebhookSecret;
  process.env.E2E_META_SOCIAL_APP_SECRET = metaSocial.appSecret;
  process.env.E2E_META_SOCIAL_VERIFY_TOKEN = metaSocial.verifyToken;
  Object.assign(process.env, vault);
  return async () => composeDown();
}
