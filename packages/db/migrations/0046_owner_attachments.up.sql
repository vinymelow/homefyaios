-- 0046 · Texto digitado e anexos na conversa do Jarvis (ADR-067; ROADMAP T-1525; INV-001, INV-004, INV-006, INV-009).
--
--  · `owner.attachment.received`: o dono mandou uma imagem ou um vídeo (o Ledger leva só o que o identifica, nunca o conteúdo);
--  · `owner_attachments`: o arquivo, SÓ-ACRÉSCIMO (nada se atualiza nem se apaga, INV-006). Fica no Postgres porque a API não tem a
--    credencial de ESCRITA do R2 (INV-001); mover para o R2 é um passo futuro do executor. Sem nome de arquivo (o nome nunca vem de
--    fora). O mesmo conteúdo (`sha256`) é uma linha só. O tipo é o da ASSINATURA do arquivo, conferido na API; aqui o banco só
--    aceita a lista fechada e que o tipo combine com o grupo.

INSERT INTO event_types (type, added_in) VALUES ('owner.attachment.received', '0046');

CREATE TABLE owner_attachments (
  id          uuid PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('image', 'video')),
  mime        text NOT NULL CHECK (mime IN (
                'image/png', 'image/jpeg', 'image/webp', 'image/gif',
                'video/mp4', 'video/quicktime', 'video/webm'
              )),
  bytes       integer NOT NULL CHECK (bytes > 0),
  sha256      text NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  data        bytea NOT NULL,
  call_id     uuid REFERENCES voice_calls (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (octet_length(data) = bytes),
  CHECK ((kind = 'image') = (mime LIKE 'image/%'))
);
CREATE INDEX owner_attachments_created_idx ON owner_attachments (created_at DESC);

CREATE FUNCTION owner_attachments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'OWNER_ATTACHMENT_IMMUTABLE: um anexo só se acrescenta, nunca muda nem se apaga' USING ERRCODE = 'integrity_constraint_violation';
END
$$;
CREATE TRIGGER owner_attachments_no_change
  BEFORE UPDATE OR DELETE ON owner_attachments
  FOR EACH ROW EXECUTE FUNCTION owner_attachments_guard();
