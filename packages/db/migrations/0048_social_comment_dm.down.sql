-- Falha de propósito se alguma resposta já foi enviada ou algum comentário foi guardado: nada se apaga (INV-006, INV-009).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_comment_replies) OR EXISTS (SELECT 1 FROM social_comments) THEN
    RAISE EXCEPTION 'há comentários ou respostas registrados: a reversão de 0048 apagaria histórico';
  END IF;
  IF EXISTS (SELECT 1 FROM credential_versions WHERE reader = 'api' AND service = 'meta_social') THEN
    RAISE EXCEPTION 'VAULT_API_HAS_META_SOCIAL: a API já guardou segredo da Meta no cofre; a reversão apagaria do cofre';
  END IF;
END
$$;
DELETE FROM event_types WHERE added_in = '0048'
  AND type IN ('social.comment.received', 'social.post.linked', 'social.post.unlinked', 'social.posts.sync_requested',
               'social.posts.synced', 'social.comment.replied');
DROP TABLE IF EXISTS social_comment_replies;
DROP TABLE IF EXISTS social_comments;
DROP TABLE IF EXISTS social_post_links;
-- O espelho dos posts publicados (ADR-074) não é histórico: a Meta é a fonte, e o agendador o lê de novo.
DROP TABLE IF EXISTS social_posts;
ALTER TABLE credential_versions DROP CONSTRAINT credential_api_reads_only_listed;
ALTER TABLE credential_versions ADD CONSTRAINT credential_api_reads_only_listed
  CHECK (reader <> 'api' OR (NOT is_write AND (service || '.' || field) IN (
    'shopify.shop_domain', 'shopify.client_secret', 'evolution.owner_number', 'r2.endpoint', 'r2.bucket',
    'r2.access_key_read', 'r2.secret_key_read', 'ultravox.api_key', 'ultravox.voice',
    'google_login.client_id', 'google_login.client_secret'
  )));
