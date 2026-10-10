-- Desfaz 0001. Os papéis são do cluster e ficam (outros bancos do mesmo cluster podem usá-los).
ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
REVOKE USAGE ON SCHEMA public FROM api_rw, agents_rw, executor_rw, scheduler_rw;
