-- 0018 · A escolha do dono no cartão dos concorrentes (M5a; ADR-044 §5, D-20; IMPLEMENTATION.md §10.8).
-- O dono não aprova "a lista": ele marca QUAIS concorrentes seguir. `approvals.selection` guarda os números do cartão (1, 2, …) que ele
-- marcou, gravados na MESMA atualização que registra a aprovação (o gatilho `approvals_guard` já impede mudar depois: aprovar é
-- definitivo). Só uma aprovação tem escolha; `NULL` = o cartão não tem escolha (todos os outros) ou "todos os listados".
ALTER TABLE approvals
  ADD COLUMN selection jsonb
    CHECK (selection IS NULL OR (jsonb_typeof(selection) = 'array' AND jsonb_array_length(selection) BETWEEN 1 AND 8)),
  ADD CONSTRAINT approvals_selection_only_on_approve CHECK (selection IS NULL OR decision = 'approve');
