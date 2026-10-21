-- 0019 · A seleção de candidatos da descoberta (M5a; ADR-044 §7, D-04, G-161; IMPLEMENTATION.md §10.8).
-- O lote traz candidatos; QUEM segue é o dono (porta 1). Selecionar um candidato cria o produto e abre o fluxo de venda (o evento
-- `product.submitted`, modo `proactive_discovery`). Esta tabela é o elo: um candidato vira no máximo UM produto (a chave primária
-- impede selecionar duas vezes, também entre duas abas ou dois pedidos ao mesmo tempo), e um produto vem de no máximo UM candidato.
-- Só-acréscimo e imutável (INV-006, INV-009): a seleção é um fato que não se desfaz; o produto segue o seu fluxo (cancelar é do Pipeline).
-- Quem escreve é a API (`api_rw`): a escolha é do dono, e o candidato (`discovery_candidates`) continua imutável.
INSERT INTO event_types (type, added_in) VALUES ('discovery.candidate.selected', '0019');

CREATE TABLE discovery_selections (
  candidate_id uuid PRIMARY KEY REFERENCES discovery_candidates (id),
  product_id   uuid NOT NULL UNIQUE REFERENCES products (id),
  selected_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER discovery_selections_immutable
  BEFORE UPDATE OR DELETE ON discovery_selections
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER discovery_selections_no_truncate
  BEFORE TRUNCATE ON discovery_selections
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
