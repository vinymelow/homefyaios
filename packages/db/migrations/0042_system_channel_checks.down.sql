-- Desfaz 0042. Os pedidos de conferência são só um sinal entre a API e o atualizador (nada foi instalado por eles): saem junto.
DROP TRIGGER IF EXISTS system_channel_checks_no_truncate ON system_channel_checks;
DROP TRIGGER IF EXISTS system_channel_checks_no_delete ON system_channel_checks;
DROP TABLE IF EXISTS system_channel_checks;
