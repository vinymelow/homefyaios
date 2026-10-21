DROP TRIGGER IF EXISTS discovery_candidates_no_truncate ON discovery_candidates;
DROP TRIGGER IF EXISTS discovery_candidates_immutable ON discovery_candidates;
DROP TABLE IF EXISTS discovery_candidates;
DROP TRIGGER IF EXISTS discovery_batches_no_truncate ON discovery_batches;
DROP TRIGGER IF EXISTS discovery_batches_no_delete ON discovery_batches;
DROP TRIGGER IF EXISTS discovery_batches_guard ON discovery_batches;
DROP FUNCTION IF EXISTS discovery_batches_guard();
DROP TABLE IF EXISTS discovery_batches;
DELETE FROM event_types
 WHERE type IN ('discovery.batch.opened', 'discovery.candidate.found', 'discovery.batch.closed')
   AND added_in = '0017';
