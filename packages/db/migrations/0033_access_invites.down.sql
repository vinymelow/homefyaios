-- Desfaz 0033. Falha de propósito se algum convite ou passkey já foi registrado no Ledger: o histórico não se apaga (INV-009).
DELETE FROM event_types WHERE type IN ('auth.invite_issued', 'auth.passkey_registered');
ALTER TABLE bootstrap_codes DROP COLUMN kind;
