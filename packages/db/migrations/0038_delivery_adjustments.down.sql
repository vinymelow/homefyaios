-- Falha de propósito se já há um ajuste gravado ou um evento `delivery.adjusted`: nada se apaga (INV-006, INV-009).
DELETE FROM event_types WHERE added_in = '0038' AND type = 'delivery.adjusted';

DROP TRIGGER IF EXISTS delivery_adjustments_no_truncate ON delivery_adjustments;
DROP TRIGGER IF EXISTS delivery_adjustments_append_only ON delivery_adjustments;
DROP TABLE IF EXISTS delivery_adjustments;
