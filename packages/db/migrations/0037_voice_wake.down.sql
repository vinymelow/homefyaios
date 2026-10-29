-- Desfaz 0037. O tipo de evento só sai se nenhum evento o usa (o Ledger não perde nada); uma confirmação `undo` já gravada impede a volta
-- da restrição antiga (nada se apaga, INV-009).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM events WHERE type = 'voice.wake') THEN
    RAISE EXCEPTION 'LEDGER_HAS_VOICE_WAKE: o Ledger já tem voice.wake';
  END IF;
  IF EXISTS (SELECT 1 FROM voice_confirmations WHERE decision = 'undo') THEN
    RAISE EXCEPTION 'VOICE_HAS_UNDO_CONFIRMATIONS: há confirmações de desfazer gravadas';
  END IF;
END
$$;
DELETE FROM event_types WHERE type = 'voice.wake' AND added_in = '0037';

ALTER TABLE voice_confirmations DROP CONSTRAINT voice_confirmations_decision_check;
ALTER TABLE voice_confirmations ADD CONSTRAINT voice_confirmations_decision_check
  CHECK (decision IN ('approve', 'reject', 'defer'));

ALTER TABLE voice_calls DROP COLUMN untrusted_turn_at;
