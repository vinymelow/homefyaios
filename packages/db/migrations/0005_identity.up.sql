-- 0005 · Identidade do operador (IMPLEMENTATION.md §11.4, ADR-016).
-- Um único operador, sem senha: passkey + sessão curta em Postgres. O banco guarda só o HASH do token de
-- sessão e do código de bootstrap; o segredo em si nunca é persistido (INV-008).

CREATE TABLE operator (
  id           smallint PRIMARY KEY CHECK (id = 1),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE passkeys (
  id            uuid PRIMARY KEY,
  operator_id   smallint NOT NULL REFERENCES operator (id),
  credential_id bytea NOT NULL UNIQUE,
  public_key    bytea NOT NULL,
  counter       bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),
  transports    text[] NOT NULL DEFAULT '{}',
  device_type   text NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up     boolean NOT NULL,
  label         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

CREATE TABLE sessions (
  id                  uuid PRIMARY KEY,
  operator_id         smallint NOT NULL REFERENCES operator (id),
  token_hash          bytea NOT NULL UNIQUE,                 -- SHA-256 do token do cookie
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  absolute_expires_at timestamptz NOT NULL,                  -- 7 dias no total
  last_strong_at      timestamptz,                           -- última asserção de passkey (confirmação forte)
  user_agent          text,
  ip                  text,
  revoked_at          timestamptz,
  CHECK (absolute_expires_at > created_at)
);

-- Código de uso único impresso por `pnpm alfred bootstrap` no servidor: autoriza o PRIMEIRO registro de passkey.
CREATE TABLE bootstrap_codes (
  id         uuid PRIMARY KEY,
  code_hash  bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  CHECK (expires_at > created_at)
);

-- Desafios do WebAuthn: curtos, de uso único (consumidos com DELETE ... RETURNING).
CREATE TABLE webauthn_challenges (
  id                uuid PRIMARY KEY,
  purpose           text NOT NULL CHECK (purpose IN ('register', 'login', 'reauth')),
  challenge         text NOT NULL,
  session_id        uuid REFERENCES sessions (id) ON DELETE CASCADE,
  bootstrap_code_id uuid REFERENCES bootstrap_codes (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX webauthn_challenges_expiry_idx ON webauthn_challenges (expires_at);

-- Todo POST do Jarvis envia Idempotency-Key; a resposta é guardada por 24 horas (§11.1).
CREATE TABLE api_idempotency (
  key          text PRIMARY KEY CHECK (char_length(key) BETWEEN 8 AND 200),
  route        text NOT NULL,
  request_hash text NOT NULL,
  status       int NOT NULL,
  body         jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX api_idempotency_expiry_idx ON api_idempotency (expires_at);
