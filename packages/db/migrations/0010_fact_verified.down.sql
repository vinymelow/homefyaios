-- Desfaz 0010 (desenvolvimento e testes; produção só sobe). Falha de propósito se já existirem eventos desse tipo (a FK protege o Ledger).
DELETE FROM event_types WHERE type = 'fact.verified';
