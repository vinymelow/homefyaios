/**
 * TESTE DE CONTRATO da escrita na Shopify (INV-007, T-302: "documento inválido quebra o CI"; ADR-036 ponto 8).
 *
 * O documento de escrita (`mutations.ts`) é validado contra o schema da versão FIXADA, em duas camadas, como as consultas:
 *  1. o SUBCONJUNTO escrito à mão (`fake/sdl.ts`), em todo `pnpm test:contract`, sem rede;
 *  2. o schema REAL, quando `SHOPIFY_SCHEMA_FILE` aponta para a introspecção oficial (o workflow `shopify-schema.yml` faz isso
 *     todo dia): é ele que acusa um subconjunto errado e uma mutação que a Shopify mudou. Sem o arquivo, a camada 2 aparece
 *     como "pulada", nunca como verde.
 *
 * Também prova, pelo código-fonte do conector, que ele só sabe fazer UMA escrita: nada de tema, arquivo, preço, estoque,
 * mídia, coleção, webhook ou exclusão ("nenhum arquivo de tema alterado" vale por construção, critério do M3).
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
import { SHOPIFY_SDL } from '../../src/connectors/shopify/fake/sdl';
import { ALL_MUTATIONS, PRODUCT_CONTENT_UPDATE } from '../../src/connectors/shopify/mutations';

const APP = fileURLToPath(new URL('../../', import.meta.url));

function realSchema(): GraphQLSchema | null {
  const file = process.env.SHOPIFY_SCHEMA_FILE;
  if (!file) return null;
  if (!existsSync(file))
    throw new Error('SHOPIFY_SCHEMA_FILE aponta para um arquivo que não existe');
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
] as const)('mutação × %s', (_name, schema, isReal) => {
  const run = it.skipIf(isReal && schema === null);

  for (const [name, source] of Object.entries(ALL_MUTATIONS)) {
    run(`${name} é válida`, () => {
      expect(messages(schema as GraphQLSchema, source)).toEqual([]);
    });
  }

  run('um campo que não existe é acusado (o teste pegaria uma mutação quebrada)', () => {
    expect(
      messages(schema as GraphQLSchema, PRODUCT_CONTENT_UPDATE.replace('userErrors', 'userErrorz')),
    ).not.toEqual([]);
    expect(
      messages(
        schema as GraphQLSchema,
        PRODUCT_CONTENT_UPDATE.replace('ProductUpdateInput!', 'ProductInput!'),
      ),
    ).not.toEqual([]);
  });
});

describe('o escritor só sabe fazer uma escrita (INV-001, ADR-036 ponto 8)', () => {
  it('todo documento é uma única `mutation` com um único campo de raiz: productUpdate', () => {
    for (const [name, source] of Object.entries(ALL_MUTATIONS)) {
      const definitions = parse(source).definitions;
      expect(definitions, name).toHaveLength(1);
      const op = definitions[0]!;
      expect(op.kind).toBe(Kind.OPERATION_DEFINITION);
      if (op.kind !== Kind.OPERATION_DEFINITION) continue;
      expect(op.operation).toBe('mutation');
      const roots = op.selectionSet.selections.flatMap((s) =>
        s.kind === Kind.FIELD ? [s.name.value] : [],
      );
      expect(roots).toEqual(['productUpdate']);
    }
  });

  it('o código do escritor não menciona nenhuma outra escrita', () => {
    const files = ['mutations.ts', 'writer.ts'].map((f) =>
      readFileSync(`${APP}src/connectors/shopify/${f}`, 'utf8')
        // O comentário explica o que NÃO existe; só o código conta.
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, ''),
    );
    for (const source of files) {
      expect(source).not.toMatch(
        /productDelete|productCreate|productDuplicate|productVariant|inventory|theme|assets?Upsert|files?Create|files?Update|fileDelete|webhookSubscription|collection|metafield|publishable|orderUpdate|refund|discount/i,
      );
    }
  });

  it('a entrada da mutação, no schema, aceita descrição e SEO (e o executor só usa esses dois)', () => {
    const input = subset.getType('ProductUpdateInput');
    expect(input).toBeDefined();
    expect(PRODUCT_CONTENT_UPDATE).toContain('$product: ProductUpdateInput!');
    expect(PRODUCT_CONTENT_UPDATE).not.toMatch(/\bstatus\b|\btags\b|\btitle\b|\bhandle\b/);
  });
});
