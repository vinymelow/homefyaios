-- Descer o kill switch só a partir do nível que o dono VIU (INV-011, INV-015).
--
-- Sem isto, uma tela atrasada (ou uma ordem dada de cabeça) pedia "voltar a 0" e o banco cumpria mesmo que, no
-- meio-tempo, um gatilho automático tivesse subido para 3: o dono limparia uma parada que nunca viu. Com
-- `p_expected`, a função confere o nível ATUAL sob a trava da linha e recusa a descida se for outro
-- (KILLSWITCH_LEVEL_CHANGED). Sem `p_expected` o comportamento é o de antes (chamadas internas, testes).
-- Subir não precisa disto: pedir um nível menor ou igual ao atual já não faz nada, e subir só reduz risco.

DROP FUNCTION lower_killswitch(smallint, text, text, uuid, uuid);

CREATE FUNCTION lower_killswitch(
  p_level          smallint,
  p_reason         text,
  p_actor          text,
  p_event_id       uuid,
  p_correlation_id uuid,
  p_expected       smallint DEFAULT NULL
) RETURNS TABLE (out_from smallint, out_to smallint, out_changed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old smallint;
BEGIN
  IF p_level NOT BETWEEN 0 AND 2 THEN
    RAISE EXCEPTION 'KILLSWITCH_BAD_LEVEL: % (lower accepts 0 to 2)', p_level USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'KILLSWITCH_REASON_REQUIRED' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT k.level INTO v_old FROM killswitch k WHERE k.id = 1 FOR UPDATE;
  IF p_expected IS NOT NULL AND p_expected <> v_old THEN
    RAISE EXCEPTION 'KILLSWITCH_LEVEL_CHANGED: expected %, current %', p_expected, v_old;
  END IF;
  IF p_level >= v_old THEN
    RETURN QUERY SELECT v_old, v_old, false;
    RETURN;
  END IF;

  UPDATE killswitch k
     SET level = p_level, changed_at = now(), changed_by = p_actor, reason = p_reason
   WHERE k.id = 1;

  PERFORM append_event(p_event_id, 'killswitch.changed', 'killswitch', 'global', p_actor,
                       p_correlation_id, NULL, NULL,
                       jsonb_build_object('from', v_old, 'to', p_level, 'reason', p_reason));
  RETURN QUERY SELECT v_old, p_level, true;
END
$$;
