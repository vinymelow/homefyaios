-- 0040 · Jarvis no domínio próprio, atrás de login Google de UMA conta (M13; ADR-056; ROADMAP T-1302; G-194; INV-001, INV-008, INV-009, INV-011).
--
--  · `passkeys.rp_id`: a passkey é presa ao RP ID da origem em que nasceu (a Tailscale e o domínio têm RP IDs diferentes). Cada credencial nova
--    guarda o dela; `NULL` = a credencial é de antes desta migração e vale na origem PRIMÁRIA (`WEBAUTHN_RP_ID`). Coluna anulável de propósito: a versão
--    anterior da API (a volta automática do updater roda a versão antiga sobre o banco migrado) segue inserindo sem ela.
--  · `access_allowed_emails`: os e-mails que podem passar pelo portão Google. Vazia de origem: ninguém entra (INV-011). Teto de 5 ativos por gatilho (o portão
--    é para UMA pessoa; um segundo endereço é o dono com outra conta). Só a API lê e grava; quem muda é o dono, com a passkey recente, e o Ledger leva
--    `access.allowlist_changed` (endereços mascarados).
--  · O cofre: a API passa a abrir mais dois campos de leitura, `google_login.client_id` e `google_login.client_secret` (ADR-052 ampliada pela ADR-053 e
--    pela ADR-056). Nunca credencial de escrita: a regra continua no banco.
--  · Eventos: `access.gate.allowed`, `access.gate.denied` e `access.allowlist_changed` (o assunto é `access_gate`).

ALTER TABLE passkeys
  ADD COLUMN rp_id text CHECK (rp_id IS NULL OR (char_length(rp_id) BETWEEN 1 AND 253 AND rp_id ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'));

CREATE TABLE access_allowed_emails (
  email      text PRIMARY KEY CHECK (email = lower(email) AND email ~ '^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{3,100}$'),
  added_at   timestamptz NOT NULL DEFAULT now(),
  -- Remover é marcar (nada se apaga: só a API toca e o histórico de quem já pôde entrar fica). Ativo = `removed_at IS NULL`.
  removed_at timestamptz
);

CREATE FUNCTION access_allowed_emails_cap() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.removed_at IS NULL
     AND (SELECT count(*) FROM access_allowed_emails WHERE removed_at IS NULL AND email <> NEW.email) >= 5 THEN
    RAISE EXCEPTION 'ACCESS_ALLOWLIST_FULL: no máximo 5 e-mails permitidos (o portão é para uma pessoa)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER access_allowed_emails_cap BEFORE INSERT OR UPDATE ON access_allowed_emails
  FOR EACH ROW EXECUTE FUNCTION access_allowed_emails_cap();

ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key',
    'google_login.client_id', 'google_login.client_secret'
  )));

INSERT INTO event_types (type, added_in) VALUES
  ('access.gate.allowed', '0040'),
  ('access.gate.denied', '0040'),
  ('access.allowlist_changed', '0040');
