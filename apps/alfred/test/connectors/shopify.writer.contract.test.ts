/**
 * TESTE DE CONTRATO da escrita na Shopify (INV-007, T-302: "documento inválido quebra o CI"; ADR-036 ponto 8).
 *
 * Os documentos de escrita (`mutations.ts`: `productUpdate`, ADR-036, e `productCreate`, ADR-059) são validados contra o schema
 * da versão FIXADA, em duas camadas, como as consultas:
 *  1. o SUBCONJUNTO escrito à mão (`fake/sdl.ts`), em todo `pnpm test:contract`, sem rede;
 *  2. o schema REAL, quando `SHOPIFY_SCHEMA_FILE` aponta para a introspecção oficial (o workflow `shopify-schema.yml` faz isso
 *     todo dia): é ele que acusa um subconjunto errado e uma mutação que a Shopify mudou. Sem o arquivo, a camada 2 aparece
 *     como "pulada", nunca como verde.
 *
 * Também prova, pelo código-fonte do conector, que ele só sabe fazer DUAS escritas (descrição e SEO; criar em rascunho): nada
 * de tema, arquivo, preço, estoque, mídia, coleção, canal de venda, webhook ou exclusão ("nenhum arquivo de tema alterado" vale
 * por construção, critério do M3), e que a criação nasce SEMPRE em rascunho (INV-006, ADR-059 ponto 1).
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
import {
  ALL_MUTATIONS,
  PRODUCT_CONTENT_UPDATE,
  PRODUCT_DRAFT_CREATE,
} from '../../src/connectors/shopify/mutations';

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
    // ADR-059: o mesmo para a criação (argumento antigo `input:`, tipo errado, campo que não existe).
    expect(
      messages(
        schema as GraphQLSchema,
        PRODUCT_DRAFT_CREATE.replace('product: $product', 'input: $product'),
      ),
    ).not.toEqual([]);
    expect(
      messages(
        schema as GraphQLSchema,
        PRODUCT_DRAFT_CREATE.replace('ProductCreateInput!', 'ProductUpdateInput!'),
      ),
    ).not.toEqual([]);
    expect(
      messages(
        schema as GraphQLSchema,
        PRODUCT_DRAFT_CREATE.replace('handle status', 'handle estado'),
      ),
    ).not.toEqual([]);
  });
});

describe('o escritor só sabe fazer duas escritas (INV-001, ADR-036 ponto 8, ADR-059)', () => {
  it('todo documento é uma única `mutation` com um único campo de raiz: productUpdate ou productCreate', () => {
    const seen: string[] = [];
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
      expect(roots).toHaveLength(1);
      seen.push(...roots);
    }
    expect(seen.sort()).toEqual(['productCreate', 'productUpdate']);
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
        /productDelete|productDuplicate|productSet|productChangeStatus|productVariant|inventory|theme|assets?Upsert|files?Create|files?Update|fileDelete|webhookSubscription|collection|metafield|publishable|publication|orderUpdate|refund|discount|price|media\b/i,
      );
    }
  });

  it('a entrada da mutação, no schema, aceita descrição e SEO (e o executor só usa esses dois)', () => {
    const input = subset.getType('ProductUpdateInput');
    expect(input).toBeDefined();
    expect(PRODUCT_CONTENT_UPDATE).toContain('$product: ProductUpdateInput!');
    expect(PRODUCT_CONTENT_UPDATE).not.toMatch(/\bstatus\b|\btags\b|\btitle\b|\bhandle\b/);
  });

  it('a criação nasce SEMPRE em rascunho: o estado é fixo no escritor e não é parâmetro de ninguém (INV-006, ADR-059)', () => {
    const input = subset.getType('ProductCreateInput');
    expect(input).toBeDefined();
    expect(PRODUCT_DRAFT_CREATE).toContain('$product: ProductCreateInput!');
    const writer = readFileSync(`${APP}src/connectors/shopify/writer.ts`, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    // O único estado que o código do escritor sabe pedir é DRAFT; ACTIVE e ARCHIVED nem aparecem.
    expect(writer).toContain("status: 'DRAFT'");
    expect(writer).not.toMatch(/'ACTIVE'|'ARCHIVED'/);
    // A interface de quem chama não tem campo de estado, preço, variante nem mídia.
    const iface = /export interface DraftProductCreate \{([\s\S]*?)\n\}/.exec(writer)?.[1] ?? '';
    expect(iface).not.toBe('');
    expect(iface).not.toMatch(/status|price|variant|media|inventory|publish/i);
  });
});
