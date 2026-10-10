-- Desfaz 0002 (desenvolvimento e testes; produção só sobe: expandir e depois contrair).
DROP FUNCTION append_event(uuid, text, text, text, text, uuid, uuid, text, jsonb, smallint);
DROP FUNCTION actor_allowed_for_role(text, text);
DROP TABLE webhook_receipts;
DROP TABLE event_dispatch;
DROP TRIGGER events_notify ON events;
DROP FUNCTION notify_event();
DROP TRIGGER events_no_truncate ON events;
DROP TRIGGER events_append_only ON events;
DROP FUNCTION forbid_mutation();
DROP TABLE events;
DROP TABLE event_types;
