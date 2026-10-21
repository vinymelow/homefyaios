DROP TRIGGER IF EXISTS discovery_selections_no_truncate ON discovery_selections;
DROP TRIGGER IF EXISTS discovery_selections_immutable ON discovery_selections;
DROP TABLE IF EXISTS discovery_selections;
DELETE FROM event_types WHERE type = 'discovery.candidate.selected' AND added_in = '0019';
