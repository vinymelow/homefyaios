-- Desfaz 0003. Falha de propósito se já existirem eventos desses tipos (a FK protege o Ledger).
DELETE FROM event_types WHERE added_in = '0003';
