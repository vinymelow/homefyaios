-- Desfaz 0046. Falha de propósito se já há anexo guardado: nada se apaga (INV-006); exporte os arquivos antes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM owner_attachments) THEN
    RAISE EXCEPTION 'OWNER_ATTACHMENTS_NOT_EMPTY: já há anexos do dono guardados; a reversão os apagaria';
  END IF;
END
$$;
DROP TRIGGER owner_attachments_no_change ON owner_attachments;
DROP FUNCTION owner_attachments_guard();
DROP TABLE owner_attachments;
DELETE FROM event_types WHERE type = 'owner.attachment.received';
