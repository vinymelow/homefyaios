-- O dono confirma um fato do produto no Jarvis (M2-g; RECONCILIATION G-52). Confirmar é uma ação nova, então vai ao Ledger
-- (INV-009): o tipo entra no catálogo de eventos do banco. O conteúdo do fato continua na tabela `product_facts`, que não se
-- edita: a confirmação é uma linha nova (mesmo valor, `verified_by = operator`) e a anterior fica marcada como substituída.
INSERT INTO event_types (type, added_in) VALUES ('fact.verified', '0010');
