/**
 * O validador de operações do teste de contrato (INV-007). A introspecção oficial da Shopify tem campos de implementação
 * `@deprecated` sob campos de interface que não são: o `validate()` do graphql 17 recusa o schema inteiro por isso, e o job
 * noturno `shopify-schema` falhava antes de olhar uma única consulta. `validateOperation` roda as mesmas regras e pula só essa
 * asserção, sem deixar de acusar uma consulta errada.
 */
import { buildSchema, parse, validate } from 'graphql';
import { describe, expect, it } from 'vitest';
import { validateOperation } from './validate-operation';

// Como a Shopify: `Product.id` é `@deprecated` e `Node.id` não é.
const SDL = `
  interface Node { id: ID! }
  type Product implements Node { id: ID! @deprecated(reason: "use handle") title: String! handle: String! }
  type Query { product: Product }
`;
const schema = buildSchema(SDL);

describe('validateOperation (INV-007)', () => {
  it('a premissa: o `validate()` do graphql 17 recusa um schema assim antes de olhar a consulta', () => {
    expect(() => validate(schema, parse('{ product { title } }'))).toThrow(
      /Interface field Node\.id is not deprecated, so implementation field Product\.id must not be deprecated/,
    );
  });

  it('uma consulta válida passa, mesmo com o schema nesse estado', () => {
    expect(validateOperation(schema, parse('{ product { title handle } }'))).toEqual([]);
  });

  it('uma consulta com campo que não existe é acusada (o teste de contrato continua pegando consulta quebrada)', () => {
    const errors = validateOperation(schema, parse('{ product { titel } }'));
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringContaining('Cannot query field "titel" on type "Product"'),
    ]);
  });

  it('as outras regras do `validate()` valem: variável não declarada e fragmento que não existe', () => {
    expect(validateOperation(schema, parse('{ product { title ...Faltando } }')).length).toBe(1);
    expect(
      validateOperation(schema, parse('query { product(id: $x) { title } }')).length,
    ).toBeGreaterThan(0);
  });
});
