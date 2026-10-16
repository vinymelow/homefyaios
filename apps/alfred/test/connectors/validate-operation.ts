/**
 * Valida UMA operação GraphQL contra um schema SEM exigir que o schema inteiro seja válido (INV-007).
 *
 * O `validate()` do graphql 17 recusa o schema antes de olhar a operação (`assertValidSchema`), e a introspecção OFICIAL da
 * Shopify não passa nessa checagem: ela publica campos de implementação marcados `@deprecated` cujo campo de interface não é
 * (`ChannelDefinition.id`, `Customer.hasTimelineComment`, `MediaImage.metafield`...). É um defeito de modelagem do schema deles, que
 * não muda em nada o que uma consulta pode pedir, e derrubava o job noturno `shopify-schema` desde o primeiro dia. Este validador
 * roda as MESMAS regras do `validate()` (`specifiedRules`) e pula só essa asserção.
 */
import {
  specifiedRules,
  TypeInfo,
  ValidationContext,
  visit,
  visitInParallel,
  visitWithTypeInfo,
  type DocumentNode,
  type GraphQLError,
  type GraphQLSchema,
} from 'graphql';

export function validateOperation(
  schema: GraphQLSchema,
  document: DocumentNode,
): readonly GraphQLError[] {
  const errors: GraphQLError[] = [];
  const typeInfo = new TypeInfo(schema);
  const context = new ValidationContext(schema, document, typeInfo, (error) => {
    errors.push(error);
  });
  const visitor = visitInParallel(specifiedRules.map((rule) => rule(context)));
  visit(document, visitWithTypeInfo(typeInfo, visitor));
  return errors;
}
