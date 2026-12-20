-- 0048 · Comentário "I want" → direct com o link do produto (M15; ADR-073; INV-001, INV-003, INV-004, INV-006, INV-009).
--
--  · `social_post_links`: a ligação post → produto que o DONO faz no Jarvis (uma por post; trocar o produto ou desligar é UPDATE da API, e cada
--    mudança vira evento no Ledger). Anúncios não precisam de ligação: o produto vem de `ad_entities`.
--  · `social_comments`: os comentários que CASARAM com a palavra, só com os ids que a Meta usa para responder. Sem o texto e sem quem comentou
--    (INV-004, §16.2). Só-acréscimo; a Meta reentregando o mesmo comentário bate na chave única.
--  · `social_comment_replies`: a resposta privada que o executor X3 mandou. Só-acréscimo; UMA por comentário (a Meta também só aceita uma).
--  · `social_posts` (ADR-074): o espelho dos posts publicados na Página e no Instagram (pelo ClickUp ou por qualquer outro lugar), que o agendador
--    lê com o token SÓ de leitura, para o dono escolher o produto de cada post sem colar id. O começo da legenda é dado de fora (INV-004): só é
--    mostrado ao dono. Espelho: o agendador acrescenta e atualiza; nada é apagado.
--  · os eventos `social.comment.received`, `social.post.linked`, `social.post.unlinked`, `social.posts.sync_requested`, `social.posts.synced` e
--    `social.comment.replied`.

CREATE TABLE social_post_links (
  id          uuid PRIMARY KEY,
  platform    text NOT NULL CHECK (platform IN ('instagram', 'facebook')),
  post_id     text NOT NULL CHECK (post_id ~ '^[0-9]{1,32}(_[0-9]{1,32})?$'),
  product_id  uuid NOT NULL REFERENCES products (id),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, post_id)
);

CREATE TABLE social_comments (
  id            uuid PRIMARY KEY,
  platform      text NOT NULL CHECK (platform IN ('instagram', 'facebook')),
  comment_id    text NOT NULL CHECK (comment_id ~ '^[0-9]{1,32}(_[0-9]{1,32})?$'),
  post_id       text NOT NULL CHECK (post_id ~ '^[0-9]{1,32}(_[0-9]{1,32})?$'),
  ad_id         text CHECK (ad_id IS NULL OR ad_id ~ '^[0-9]{1,32}$'),
  -- Quando a pessoa comentou (o prazo da Meta conta daqui). Sem a hora no webhook, a da chegada.
  commented_at  timestamptz NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, comment_id)
);
CREATE INDEX social_comments_post_idx ON social_comments (platform, post_id, commented_at DESC);

CREATE TABLE social_comment_replies (
  id            uuid PRIMARY KEY,
  comment_id    uuid NOT NULL UNIQUE REFERENCES social_comments (id),
  proposal_id   uuid NOT NULL REFERENCES proposals (id),
  product_id    uuid NOT NULL REFERENCES products (id),
  source        text NOT NULL CHECK (source IN ('post', 'ad')),
  mode          text NOT NULL CHECK (mode IN ('real', 'fake')),
  -- O id da mensagem que a Meta devolveu (nulo se a resposta veio sem ele).
  message_id    text CHECK (message_id IS NULL OR (message_id <> '' AND char_length(message_id) <= 200)),
  rollback_ref  text NOT NULL CHECK (rollback_ref <> '' AND char_length(rollback_ref) <= 200),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_comment_replies_created_idx ON social_comment_replies (created_at);

CREATE TABLE social_posts (
  platform       text NOT NULL CHECK (platform IN ('instagram', 'facebook')),
  post_id        text NOT NULL CHECK (post_id ~ '^[0-9]{1,32}(_[0-9]{1,32})?$'),
  permalink      text CHECK (permalink IS NULL OR (permalink ~ '^https://' AND char_length(permalink) <= 500)),
  caption        text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 200),
  media_kind     text NOT NULL CHECK (media_kind IN ('reel', 'video', 'image', 'carousel', 'text')),
  published_at   timestamptz NOT NULL,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  synced_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, post_id)
);
CREATE INDEX social_posts_published_idx ON social_posts (published_at DESC);
CREATE TRIGGER social_posts_no_delete BEFORE DELETE ON social_posts FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER social_posts_no_truncate BEFORE TRUNCATE ON social_posts FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER social_comments_append_only BEFORE UPDATE OR DELETE ON social_comments FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER social_comments_no_truncate BEFORE TRUNCATE ON social_comments FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER social_comment_replies_append_only BEFORE UPDATE OR DELETE ON social_comment_replies FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER social_comment_replies_no_truncate BEFORE TRUNCATE ON social_comment_replies FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
-- A ligação nunca é apagada (INV-006): desligar é `active = false`.
CREATE TRIGGER social_post_links_no_delete BEFORE DELETE ON social_post_links FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER social_post_links_no_truncate BEFORE TRUNCATE ON social_post_links FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

INSERT INTO event_types (type, added_in) VALUES
  ('social.comment.received', '0048'),
  ('social.post.linked', '0048'),
  ('social.post.unlinked', '0048'),
  ('social.posts.sync_requested', '0048'),
  ('social.posts.synced', '0048'),
  ('social.comment.replied', '0048');

-- A API confere o webhook da Meta (ADR-073 ponto 2): o app secret e o token de verificação entram na lista FECHADA do que ela abre do cofre.
-- O token da Página (escrita) fica fora: a regra continua no banco (INV-001).
ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key', 'ultravox.voice',
    'google_login.client_id', 'google_login.client_secret',
    'meta_social.app_secret', 'meta_social.verify_token'
  )));
