-- Falha de propósito se já há sinal, rascunho ou envio gravado, ou um evento deste marco: nada se apaga (INV-006, INV-009).
DELETE FROM event_types WHERE added_in = '0039'
  AND type IN ('store.signal.received', 'retention.reply.drafted', 'retention.reply.sent');

DROP TRIGGER IF EXISTS retention_reply_sends_no_truncate ON retention_reply_sends;
DROP TRIGGER IF EXISTS retention_reply_sends_append_only ON retention_reply_sends;
DROP TRIGGER IF EXISTS retention_reply_drafts_no_truncate ON retention_reply_drafts;
DROP TRIGGER IF EXISTS retention_reply_drafts_append_only ON retention_reply_drafts;
DROP TRIGGER IF EXISTS store_signals_no_truncate ON store_signals;
DROP TRIGGER IF EXISTS store_signals_append_only ON store_signals;
DROP TABLE IF EXISTS retention_reply_sends;
DROP TABLE IF EXISTS retention_reply_drafts;
DROP TABLE IF EXISTS store_signals;
