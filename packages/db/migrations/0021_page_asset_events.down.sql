DELETE FROM event_types
 WHERE type IN ('page.asset.planned', 'page.asset.generated', 'page.asset.failed', 'page.assets.approved')
   AND added_in = '0021';
