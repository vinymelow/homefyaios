-- Falha de propósito se o dono já pediu algo à Dreamina ou se um vídeo já foi pedido a ela: nada se apaga (INV-006, INV-009), e a checagem
-- antiga de `creatives.provider` não aceita essas linhas.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM dreamina_requests) THEN
    RAISE EXCEPTION 'DREAMINA_HAS_HISTORY: há pedidos da Dreamina gravados; a reversão apagaria o histórico';
  END IF;
END
$$;
DROP TRIGGER IF EXISTS dreamina_requests_no_truncate ON dreamina_requests;
DROP TRIGGER IF EXISTS dreamina_requests_no_delete ON dreamina_requests;
DROP TRIGGER IF EXISTS dreamina_requests_guard ON dreamina_requests;
DROP TABLE IF EXISTS dreamina_requests;
DROP FUNCTION IF EXISTS dreamina_requests_guard();

ALTER TABLE creatives DROP CONSTRAINT creatives_provider_check;
ALTER TABLE creatives ADD CONSTRAINT creatives_provider_check CHECK (provider IN ('kling', 'veo', 'fake'));
