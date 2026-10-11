-- O orquestrador responde ao pedido do dono (`run.control_requested`): cumpre ou recusa, e o Ledger guarda a resposta
-- (INV-009). Sem isto um pedido recusado, ou um cancelamento de execução que já estava BLOCKED, não deixaria rastro.
INSERT INTO event_types (type, added_in) VALUES ('run.control_resolved', '0011');
