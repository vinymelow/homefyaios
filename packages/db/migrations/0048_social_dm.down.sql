-- Desfaz 0048. Falha de propósito se o X6 já agiu, se algum comentário ou ligação foi gravado, ou se a API já guardou a credencial do webhook
-- da Meta no cofre: as checagens antigas não aceitam essas linhas e a reversão apagaria histórico. Nada se apaga (INV-006, INV-009).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM events WHERE actor = 'executor:X6' OR type LIKE 'social.%') THEN
    RAISE EXCEPTION 'LEDGER_HAS_SOCIAL_EVENTS: o Ledger já tem eventos do M15 (social.* ou executor:X6)';
  END IF;
  IF EXISTS (SELECT 1 FROM actions WHERE executor = 'X6') OR EXISTS (SELECT 1 FROM killswitch WHERE changed_by = 'executor:X6') THEN
    RAISE EXCEPTION 'X6_HAS_ACTED: o executor X6 já gravou ações';
  END IF;
  IF EXISTS (SELECT 1 FROM social_post_links) OR EXISTS (SELECT 1 FROM social_comments) OR EXISTS (SELECT 1 FROM social_messages) THEN
    RAISE EXCEPTION 'SOCIAL_HAS_ROWS: há ligações, comentários ou DMs gravados; a reversão os apagaria';
  END IF;
  IF EXISTS (SELECT 1 FROM credential_versions WHERE reader = 'api' AND service = 'meta_social') THEN
    RAISE EXCEPTION 'VAULT_API_HAS_META_SOCIAL: a API já guardou a credencial do webhook da Meta; a reversão apagaria do cofre';
  END IF;
END
$$;

ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key', 'ultravox.voice',
    'google_login.client_id', 'google_login.client_secret'
  )));

DROP TABLE social_messages;
DROP FUNCTION social_messages_guard();
DROP TABLE social_comments;
DROP TABLE social_post_links;
DROP FUNCTION social_post_links_guard();

ALTER TABLE actions DROP CONSTRAINT actions_executor_check;
ALTER TABLE actions ADD CONSTRAINT actions_executor_check CHECK (executor ~ '^X[1-5]$');
CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    WHEN 'updater_rw'   THEN p_actor = 'system'
    ELSE true
  END
$$;
ALTER TABLE killswitch DROP CONSTRAINT killswitch_changed_by_check;
ALTER TABLE killswitch ADD CONSTRAINT killswitch_changed_by_check
  CHECK (changed_by ~ '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');
ALTER TABLE events DROP CONSTRAINT events_actor_check;
ALTER TABLE events ADD CONSTRAINT events_actor_check
  CHECK (actor ~ '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$');

DELETE FROM event_types WHERE added_in = '0048';
