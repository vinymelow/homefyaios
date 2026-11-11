/**
 * TESTE DE CONTRATO da Shopify (INV-007, T-101: "consulta inválida quebra o CI").
 *
 * Cada documento GraphQL do conector é validado contra o schema da API na versão FIXADA. Há duas camadas:
 *  1. o SUBCONJUNTO escrito à mão (`fake/sdl.ts`): roda em todo `pnpm test:contract`, sem rede;
 *  2. o schema REAL da versão, quando `SHOPIFY_SCHEMA_FILE` aponta para a introspecção oficial. O workflow
 *     `shopify-schema.yml` baixa esse arquivo todo dia e roda esta mesma suíte: é ele que acusa um subconjunto errado e
 *     uma versão que a Shopify mudou em silêncio. Sem o arquivo, a camada 2 aparece como "pulada", nunca como verde.
 *
 * Também prova que o LEITOR é só de leitura (nenhuma mutação nos documentos dele; a loja falsa conhece uma única, a do
 * escritor do M3, validada em `shopify.writer.contract.test.ts`) e que a versão está escrita igual no código, no ADR-010 e
 * na Especificação.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildClientSchema,
  buildSchema,
  Kind,
  parse,
  type GraphQLSchema,
  type IntrospectionQuery,
} from 'graphql';
import { describe, expect, it } from 'vitest';
import { validateOperation } from './validate-operation';
import { ALL_QUERIES, PRODUCT_BY_ID, PRODUCTS_PAGE } from '../../src/connectors/shopify/queries';
import { SHOPIFY_SDL } from '../../src/connectors/shopify/fake/sdl';
import { SHOPIFY_API_VERSION } from '../../src/connectors/shopify/version';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

function realSchema(): GraphQLSchema | null {
  const file = process.env.SHOPIFY_SCHEMA_FILE;
  if (!file) return null;
  if (!existsSync(file))
    throw new Error(`SHOPIFY_SCHEMA_FILE aponta para um arquivo que não existe`);
  const json = JSON.parse(readFileSync(file, 'utf8')) as {
    data?: IntrospectionQuery;
    __schema?: IntrospectionQuery['__schema'];
  };
  const introspection = json.data ?? (json.__schema ? (json as IntrospectionQuery) : null);
  if (!introspection)
    throw new Error('SHOPIFY_SCHEMA_FILE não é uma introspecção (falta __schema)');
  return buildClientSchema(introspection);
}

const subset = buildSchema(SHOPIFY_SDL);
const real = realSchema();

const messages = (schema: GraphQLSchema, source: string): string[] =>
  validateOperation(schema, parse(source)).map((e) => e.message);

describe.each([
  ['subconjunto escrito à mão', subset, false],
  ['schema real da versão fixada', real, true],
] as const)('consultas × %s', (_name, schema, isReal) => {
  const run = it.skipIf(isReal && schema === null);

  for (const [name, source] of Object.entries(ALL_QUERIES)) {
    run(`${name} é válida`, () => {
      expect(messages(schema as GraphQLSchema, source)).toEqual([]);
    });
  }

  run('um campo que não existe é acusado (o teste pegaria uma consulta quebrada)', () => {
    expect(
      messages(schema as GraphQLSchema, PRODUCTS_PAGE.replace('handle', 'handel')),
    ).not.toEqual([]);
    expect(
      messages(schema as GraphQLSchema, PRODUCT_BY_ID.replace('$variantsFirst: Int!', '')),
    ).not.toEqual([]);
  });
});

describe('o LEITOR é só de leitura (INV-001)', () => {
  it('todo documento é uma única `query`', () => {
    for (const [name, source] of Object.entries(ALL_QUERIES)) {
      const definitions = parse(source).definitions;
      expect(definitions, name).toHaveLength(1);
      const op = definitions[0]!;
      expect(op.kind).toBe(Kind.OPERATION_DEFINITION);
      if (op.kind === Kind.OPERATION_DEFINITION) expect(op.operation).toBe('query');
    }
  });

  it('o schema da loja falsa tem DUAS mutações, as do escritor (`productUpdate`, M3; `productCreate`, ADR-059); qualquer outra nem passa na validação', () => {
    expect(Object.keys(subset.getMutationType()?.getFields() ?? {}).sort()).toEqual([
      'productCreate',
      'productUpdate',
    ]);
    const attempt = messages(
      subset,
      'mutation Apagar { productDelete(input: { id: "gid://shopify/Product/1" }) { deletedProductId } }',
    );
    expect(attempt.length).toBeGreaterThan(0);
  });

  it('nenhum documento do conector menciona uma mutação conhecida', () => {
    for (const source of Object.values(ALL_QUERIES)) {
      expect(source).not.toMatch(
        /\bmutation\b|productUpdate|productCreate|productDelete|webhookSubscriptionCreate/,
      );
    }
  });
});

describe('a versão fixada (ADR-010, INV-007)', () => {
  it('é 2026-10 no código, no ADR-010 e na Especificação', () => {
    expect(SHOPIFY_API_VERSION).toBe('2026-10');
    const adr = readFileSync(`${ROOT}docs/adr/ADR-010-shopify.md`, 'utf8');
    expect(adr).toContain(`\`${SHOPIFY_API_VERSION}\``);
    const spec = readFileSync(`${ROOT}docs/IMPLEMENTATION.md`, 'utf8');
    expect(spec).toMatch(new RegExp(`SHOPIFY_API_VERSION\`[^\\n]*\`${SHOPIFY_API_VERSION}\``));
  });
});
