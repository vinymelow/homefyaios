DELETE FROM event_types
 WHERE type IN ('ads.plan.proposed', 'ads.shadow.proposed', 'ads.shadow.answered', 'ads.account.synced')
   AND added_in = '0022';
