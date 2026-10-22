-- 0026 · O cofre de credenciais do Painel (M7; ADR-045; T-701/T-702). O dono conecta as contas pela tela; o segredo é CIFRADO no servidor
-- com a chave PÚBLICA do processo que vai usá-lo, e só esse processo tem a chave privada para decifrar (cifra selada: a API só consegue
-- cifrar, INV-001). Cada versão é só-acréscimo (INV-009); revogar é uma linha nova, nunca um apagar (INV-006).
--
-- Quem lê o quê é imposto pelo BANCO, não só pelo código: o privilégio por coluna impede a API de ler o texto cifrado, e a segurança por
-- linha (RLS) deixa cada processo ver só as linhas endereçadas a ele.

CREATE TABLE credential_versions (
  id              uuid PRIMARY KEY,
  service         text NOT NULL CHECK (service ~ '^[a-z][a-z0-9_]{1,30}$'),
  field           text NOT NULL CHECK (field ~ '^[a-z][a-z0-9_]{1,30}$'),
  -- O processo que decifra esta linha. A API nunca é destinatária.
  reader          text NOT NULL CHECK (reader IN ('executor', 'agents', 'scheduler')),
  -- Credencial de ESCRITA só tem o executor como destinatário (INV-001): a regra mora no banco.
  is_write        boolean NOT NULL,
  version         integer NOT NULL CHECK (version >= 1),
  -- Identifica a chave pública usada (primeiros bytes do hash), para girar a chave do processo sem adivinhar.
  key_id          text NOT NULL CHECK (key_id ~ '^[0-9a-f]{16}$'),
  ephemeral_pub   bytea NOT NULL CHECK (octet_length(ephemeral_pub) = 32),
  nonce           bytea NOT NULL CHECK (octet_length(nonce) = 12),
  ciphertext      bytea NOT NULL CHECK (octet_length(ciphertext) BETWEEN 17 AND 8192),
  last4           text NOT NULL CHECK (char_length(last4) <= 4),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text NOT NULL CHECK (created_by = 'operator'),
  UNIQUE (service, field, reader, version),
  CONSTRAINT credential_write_only_executor CHECK (NOT is_write OR reader = 'executor')
);
CREATE INDEX credential_versions_slot_idx ON credential_versions (service, field, reader, version DESC);

-- Revogar: uma linha por campo. A credencial vigente de um campo é a versão mais nova criada DEPOIS da última revogação.
CREATE TABLE credential_revocations (
  id          uuid PRIMARY KEY,
  service     text NOT NULL CHECK (service ~ '^[a-z][a-z0-9_]{1,30}$'),
  field       text NOT NULL CHECK (field ~ '^[a-z][a-z0-9_]{1,30}$'),
  revoked_at  timestamptz NOT NULL DEFAULT now(),
  revoked_by  text NOT NULL CHECK (revoked_by = 'operator')
);
CREATE INDEX credential_revocations_slot_idx ON credential_revocations (service, field, revoked_at DESC);

-- O resultado do último "testar conexão" (feito pelo processo dono, só leitura). Sem segredo: só se deu certo e uma frase curta.
CREATE TABLE credential_tests (
  id          uuid PRIMARY KEY,
  service     text NOT NULL CHECK (service ~ '^[a-z][a-z0-9_]{1,30}$'),
  field       text NOT NULL CHECK (field ~ '^[a-z][a-z0-9_]{1,30}$'),
  version     integer NOT NULL CHECK (version >= 1),
  ok          boolean NOT NULL,
  message     text NOT NULL CHECK (message <> '' AND char_length(message) <= 200),
  tested_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credential_tests_slot_idx ON credential_tests (service, field, tested_at DESC);

CREATE TRIGGER credential_versions_append_only BEFORE UPDATE OR DELETE ON credential_versions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER credential_versions_no_truncate BEFORE TRUNCATE ON credential_versions FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER credential_revocations_append_only BEFORE UPDATE OR DELETE ON credential_revocations FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER credential_revocations_no_truncate BEFORE TRUNCATE ON credential_revocations FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER credential_tests_append_only BEFORE UPDATE OR DELETE ON credential_tests FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER credential_tests_no_truncate BEFORE TRUNCATE ON credential_tests FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Segurança por linha: o dono da tabela (o migrador) a ignora; cada papel de aplicação vê só o que lhe cabe.
ALTER TABLE credential_versions ENABLE ROW LEVEL SECURITY;
-- A API enxerga as linhas (para listar o estado) mas o privilégio por coluna a impede de ler o texto cifrado (ver matriz).
CREATE POLICY credential_versions_api ON credential_versions FOR ALL TO api_rw USING (true) WITH CHECK (true);
CREATE POLICY credential_versions_executor ON credential_versions FOR SELECT TO executor_rw USING (reader = 'executor');
CREATE POLICY credential_versions_agents ON credential_versions FOR SELECT TO agents_rw USING (reader = 'agents');
CREATE POLICY credential_versions_scheduler ON credential_versions FOR SELECT TO scheduler_rw USING (reader = 'scheduler');

INSERT INTO event_types (type, added_in) VALUES
  ('credential.connected', '0026'),
  ('credential.rotated', '0026'),
  ('credential.revoked', '0026'),
  ('credential.tested', '0026');
