DROP INDEX IF EXISTS proposals_released_idx;
DROP INDEX IF EXISTS actions_started_idx;
DROP INDEX IF EXISTS proposals_target_product_idx;
DROP TRIGGER IF EXISTS shopify_snapshots_insert_guard ON shopify_snapshots;
DROP FUNCTION IF EXISTS shopify_snapshots_insert_guard();
