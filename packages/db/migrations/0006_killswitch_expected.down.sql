-- Desfaz 0006: volta a `lower_killswitch` sem o nível esperado (desenvolvimento e testes; produção só sobe).
DROP FUNCTION lower_killswitch(smallint, text, text, uuid, uuid, smallint);

CREATE FUNCTION lower_killswitch(
  p_level          smallint,
  p_reason         text,
  p_actor          text,
  p_event_id       uuid,
  p_correlation_id uuid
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
