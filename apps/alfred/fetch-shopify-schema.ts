/**
 * Baixa a introspecção OFICIAL da GraphQL Admin API na versão fixada (INV-007) para um arquivo, que o teste de contrato
 * (`test/connectors/shopify.contract.test.ts`) usa como `SHOPIFY_SCHEMA_FILE`. Quem roda é o workflow
 * `.github/workflows/shopify-schema.yml`; localmente: `pnpm --filter @homefy/alfred exec tsx fetch-shopify-schema.ts out.json`.
 *
 * Usa o endpoint público de schemas da Shopify (não precisa de token): nenhum segredo entra neste script (INV-008).
 * `SHOPIFY_INTROSPECTION_URL` troca o endereço se a Shopify mudar o caminho.
 */
import { writeFileSync } from 'node:fs';
import { getIntrospectionQuery } from 'graphql';
import { SHOPIFY_API_VERSION } from './src/connectors/shopify/version';

const out = process.argv[2];
if (!out) {
  process.stderr.write('uso: tsx fetch-shopify-schema.ts <arquivo-de-saida.json>\n');
  process.exit(2);
}

const url =
  process.env.SHOPIFY_INTROSPECTION_URL ??
  `https://shopify.dev/admin-graphql-direct-proxy/${SHOPIFY_API_VERSION}`;

const response = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json' },
  body: JSON.stringify({ query: getIntrospectionQuery() }),
  redirect: 'error',
  signal: AbortSignal.timeout(60_000),
});
if (!response.ok) {
  process.stderr.write(`a Shopify respondeu HTTP ${response.status} ao baixar o schema\n`);
  process.exit(1);
}
const body = (await response.json()) as { data?: { __schema?: { types?: unknown[] } } };
const types = body.data?.__schema?.types;
if (!Array.isArray(types) || types.length < 100) {
  process.stderr.write('a resposta não parece a introspecção da Admin API (poucos tipos)\n');
  process.exit(1);
}
writeFileSync(out, JSON.stringify(body));
process.stdout.write(`schema ${SHOPIFY_API_VERSION}: ${types.length} tipos gravados em ${out}\n`);
