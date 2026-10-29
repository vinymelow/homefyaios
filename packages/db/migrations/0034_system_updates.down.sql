-- Desfaz 0034. Falha de propósito se o dono já pediu uma atualização (há pedido ou evento): o histórico não se apaga (INV-006, INV-009).
-- As leituras de saúde são só medidas da máquina; saem junto. O papel `updater_rw` é do cluster e fica (outros bancos podem usá-lo).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM system_update_requests) THEN
    RAISE EXCEPTION 'SYSTEM_UPDATE_HAS_HISTORY: há pedidos de atualização gravados; a reversão apagaria o histórico';
  END IF;
END
$$;
DELETE FROM event_types WHERE type IN ('system.update_requested', 'system.updated', 'system.update_rolled_back');

DROP FUNCTION IF EXISTS system_update_order_recorded(uuid, text);

DROP TRIGGER IF EXISTS system_health_samples_no_truncate ON system_health_samples;
DROP TRIGGER IF EXISTS system_health_samples_append_only ON system_health_samples;
DROP TABLE IF EXISTS system_health_samples;

DROP TRIGGER IF EXISTS system_update_requests_no_truncate ON system_update_requests;
DROP TRIGGER IF EXISTS system_update_requests_no_delete ON system_update_requests;
DROP TRIGGER IF EXISTS system_update_requests_guard ON system_update_requests;
DROP TABLE IF EXISTS system_update_requests;
DROP FUNCTION IF EXISTS system_update_requests_guard();

CREATE OR REPLACE FUNCTION actor_allowed_for_role(p_role text, p_actor text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_role
    WHEN 'api_rw'       THEN p_actor ~ '^(operator|shopify|meta|tiktok|system|engine:E[1-3])$'
    WHEN 'agents_rw'    THEN p_actor ~ '^agent:(A(10|[0-9])|U(0[1-9]|[1-9][0-9]))$'
    WHEN 'executor_rw'  THEN p_actor ~ '^executor:X[1-5]$'
    WHEN 'scheduler_rw' THEN p_actor = 'system'
    ELSE true
  END
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM updater_rw;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM updater_rw;
REVOKE USAGE ON SCHEMA public FROM updater_rw;
