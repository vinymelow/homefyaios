DROP TRIGGER IF EXISTS creative_reviews_no_truncate ON creative_reviews;
DROP TRIGGER IF EXISTS creative_reviews_immutable ON creative_reviews;
DROP TABLE IF EXISTS creative_reviews;
DROP TRIGGER IF EXISTS creatives_no_truncate ON creatives;
DROP TRIGGER IF EXISTS creatives_no_delete ON creatives;
DROP TRIGGER IF EXISTS creatives_guard ON creatives;
DROP TRIGGER IF EXISTS creatives_insert_guard ON creatives;
DROP FUNCTION IF EXISTS creatives_guard();
DROP FUNCTION IF EXISTS creatives_insert_guard();
DROP FUNCTION IF EXISTS creative_transition_ok(text, text, text);
DROP TABLE IF EXISTS creatives;
DELETE FROM event_types
 WHERE type IN ('creatives.requested', 'creative.planned', 'creative.checked', 'creative.audited', 'creative.reviewed', 'creative.failed')
   AND added_in = '0015';
