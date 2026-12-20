-- 0048 · Comentário vira DM com o link do produto (M15; ADR-073; RECONCILIATION G-242; INV-001, INV-003, INV-004, INV-006, INV-009, INV-011).
--
--  · O executor X6 (`executor:X6`) entra no Ledger e em `actions`: toda expressão que casa `executor:X[1-5]` / `X[1-5]` passa a casar `[1-6]`.
--  · `social_post_links`: a ligação post → produto que o DONO aprovou (`social.link_post`). Uma ligação ATIVA por post. Desligar
--    (`social.unlink_post`) grava `unlinked_at` UMA vez; nada mais muda e nada se apaga (INV-006).
--  · `social_comments`: o comentário que chegou pelo webhook com a assinatura conferida. SÓ-ACRÉSCIMO. Guarda o id, o post, um HASH de quem
--    comentou e se bateu com a palavra. NUNCA o texto, o nome nem o @ (INV-004; IMPLEMENTATION §16.2).
--  · `social_messages`: uma DM por comentário, PARA SEMPRE (UNIQUE): a linha nasce `sending` ANTES do efeito e termina `sent` ou `skipped`, com
--    o motivo. Uma DM não se apaga (`rollback_ref` = `{"kind":"none","reason":"dm_irreversivel"}`); a resposta pública, sim.
--  · O cofre: a API passa a abrir `meta_social.app_secret` (confere a assinatura do webhook), `meta_social.verify_token` (o aperto de mão) e
--    os ids da Página e da conta do Instagram (só comentários delas entram).
--    O token que ENVIA (`meta_social.page_token_write`) é de escrita: só o executor (regra que o banco já impõe, 0026).

INSERT INTO event_types (type, added_in) VALUES
  ('social.post.linked', '0048'),
  ('social.post.unlinked', '0048'),
  ('social.comment.received', '0048'),
  ('social.dm.sent', '0048'),
  ('social.dm.skipped', '0048'),
  ('social.reply.posted', '0048');

-- O X6 assina eventos e ações.
ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-6]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-6]|operator|shopify|meta|tiktok|system)$');
CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-6]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    WHEN 'updater_rw'   THEN p_actor = 'system'
    ELSE true
  END
$$;
ALTER TABLE actions DROP CONSTRAINT actions_executor_check;
ALTER TABLE actions ADD CONSTRAINT actions_executor_check CHECK (executor ~ '^X[1-6]$');

CREATE TABLE social_post_links (
  id                 uuid PRIMARY KEY,
  platform           text NOT NULL CHECK (platform IN ('instagram', 'facebook')),
  post_id            text NOT NULL CHECK (post_id ~ '^[0-9]{1,40}(_[0-9]{1,40})?$'),
  product_id         uuid NOT NULL REFERENCES products (id),
  -- O link do catálogo com a UTM, montado pela API; nunca do comentário.
  link               text NOT NULL CHECK (link ~ '^https://' AND char_length(link) <= 400),
  proposal_id        uuid NOT NULL UNIQUE REFERENCES proposals (id),
  linked_at          timestamptz NOT NULL DEFAULT now(),
  unlinked_at        timestamptz,
  unlink_proposal_id uuid UNIQUE REFERENCES proposals (id),
  CONSTRAINT social_post_links_unlink_pair CHECK ((unlinked_at IS NULL) = (unlink_proposal_id IS NULL))
);
-- Uma ligação ativa por post.
CREATE UNIQUE INDEX social_post_links_active_idx ON social_post_links (platform, post_id) WHERE unlinked_at IS NULL;

-- Desligar é a ÚNICA mudança: `unlinked_at` e `unlink_proposal_id`, de nulo para valor, uma vez. Nada se apaga.
CREATE FUNCTION social_post_links_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'SOCIAL_LINK_IMMUTABLE: ligação de post não se apaga' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.unlinked_at IS NOT NULL
     OR NEW.id <> OLD.id OR NEW.platform <> OLD.platform OR NEW.post_id <> OLD.post_id OR NEW.product_id <> OLD.product_id
     OR NEW.link <> OLD.link OR NEW.proposal_id <> OLD.proposal_id OR NEW.linked_at <> OLD.linked_at THEN
    RAISE EXCEPTION 'SOCIAL_LINK_IMMUTABLE: só se desliga uma ligação ativa, uma vez' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER social_post_links_guard BEFORE UPDATE OR DELETE ON social_post_links FOR EACH ROW EXECUTE FUNCTION social_post_links_guard();
CREATE TRIGGER social_post_links_no_truncate BEFORE TRUNCATE ON social_post_links FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE social_comments (
  platform       text NOT NULL CHECK (platform IN ('instagram', 'facebook')),
  comment_id     text NOT NULL CHECK (comment_id ~ '^[0-9]{1,40}(_[0-9]{1,40})?$'),
  post_id        text NOT NULL CHECK (post_id ~ '^[0-9]{1,40}(_[0-9]{1,40})?$'),
  commenter_hash text NOT NULL CHECK (commenter_hash ~ '^h:[0-9a-f]{64}$'),
  matched        boolean NOT NULL,
  -- Quando a Meta diz que o comentário foi feito (a janela de 7 dias conta daqui).
  commented_at   timestamptz NOT NULL,
  received_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, comment_id)
);
CREATE INDEX social_comments_post_idx ON social_comments (platform, post_id, received_at);
CREATE TRIGGER social_comments_append_only BEFORE UPDATE OR DELETE ON social_comments FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER social_comments_no_truncate BEFORE TRUNCATE ON social_comments FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE social_messages (
  id           uuid PRIMARY KEY,
  platform     text NOT NULL,
  comment_id   text NOT NULL,
  link_id      uuid REFERENCES social_post_links (id),
  status       text NOT NULL CHECK (status IN ('sending', 'sent', 'skipped')),
  skip_reason  text CHECK (skip_reason IN ('no_link', 'too_old', 'daily_cap', 'credential_missing', 'meta_rejected', 'meta_unexpected')),
  mode         text CHECK (mode IN ('real', 'fake')),
  -- O id que a Meta devolveu para a DM e para a resposta pública (texto de fora: forma fechada).
  dm_ref       text CHECK (dm_ref IS NULL OR (dm_ref <> '' AND char_length(dm_ref) <= 200)),
  reply_id     text CHECK (reply_id IS NULL OR reply_id ~ '^[0-9]{1,40}(_[0-9]{1,40})?$'),
  rollback_ref text CHECK (rollback_ref IS NULL OR char_length(rollback_ref) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- Uma DM por comentário, para sempre (ADR-073 ponto 4).
  CONSTRAINT social_messages_one_per_comment UNIQUE (platform, comment_id),
  FOREIGN KEY (platform, comment_id) REFERENCES social_comments (platform, comment_id),
  CONSTRAINT social_messages_skip_reason CHECK ((status = 'skipped') = (skip_reason IS NOT NULL)),
  CONSTRAINT social_messages_sent_complete CHECK (status <> 'sent' OR (link_id IS NOT NULL AND mode IS NOT NULL AND rollback_ref IS NOT NULL))
);
-- O teto do dia conta o que saiu e o que está saindo.
CREATE INDEX social_messages_day_idx ON social_messages (created_at) WHERE status IN ('sending', 'sent');

-- `sending` → `sent` ou `skipped`, uma vez. Depois de `sent`, só a resposta pública (`reply_id`, nulo para valor) ainda se grava. Nada se apaga.
CREATE FUNCTION social_messages_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'SOCIAL_MESSAGE_IMMUTABLE: DM não se apaga' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.platform <> OLD.platform OR NEW.comment_id <> OLD.comment_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'SOCIAL_MESSAGE_IMMUTABLE: a identidade da DM não muda' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'skipped' THEN
    RAISE EXCEPTION 'SOCIAL_MESSAGE_FINAL: DM pulada não volta' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'sent' AND (
       NEW.status <> 'sent' OR NEW.link_id IS DISTINCT FROM OLD.link_id OR NEW.mode IS DISTINCT FROM OLD.mode
       OR NEW.dm_ref IS DISTINCT FROM OLD.dm_ref OR NEW.rollback_ref IS DISTINCT FROM OLD.rollback_ref
       OR (OLD.reply_id IS NOT NULL AND NEW.reply_id IS DISTINCT FROM OLD.reply_id)) THEN
    RAISE EXCEPTION 'SOCIAL_MESSAGE_FINAL: DM enviada só ganha a resposta pública' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER social_messages_guard BEFORE UPDATE OR DELETE ON social_messages FOR EACH ROW EXECUTE FUNCTION social_messages_guard();
CREATE TRIGGER social_messages_no_truncate BEFORE TRUNCATE ON social_messages FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- O cofre: o que a API abre para conferir o webhook da Meta (nunca escrita).
ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key', 'ultravox.voice',
    'google_login.client_id', 'google_login.client_secret',
    'meta_social.app_secret', 'meta_social.verify_token', 'meta_social.page_id', 'meta_social.ig_user_id'
  )));
