ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_selection_only_on_approve;
ALTER TABLE approvals DROP COLUMN IF EXISTS selection;
