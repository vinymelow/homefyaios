-- Desfaz 0044. Sem a função, o runtime dos agentes volta a ter só o teto por tarefa.
DROP FUNCTION IF EXISTS ai_daily_cap_reached(timestamptz, timestamptz);
