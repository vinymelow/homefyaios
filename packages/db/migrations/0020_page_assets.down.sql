DROP TRIGGER IF EXISTS page_assets_no_truncate ON page_assets;
DROP TRIGGER IF EXISTS page_assets_no_delete ON page_assets;
DROP TRIGGER IF EXISTS page_assets_guard ON page_assets;
DROP TRIGGER IF EXISTS page_assets_insert_guard ON page_assets;
DROP FUNCTION IF EXISTS page_assets_guard();
DROP FUNCTION IF EXISTS page_assets_insert_guard();
DROP FUNCTION IF EXISTS page_asset_transition_ok(text, text, text);
DROP TABLE IF EXISTS page_assets;
