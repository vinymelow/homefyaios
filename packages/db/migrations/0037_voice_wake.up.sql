-- 0037 · Jarvis "voz primeiro" (M12; ADR-054 pontos 3 e 4; ROADMAP T-1201, T-1203, T-1204; INV-004, INV-026).
--
--  · `voice.wake`: a chamada nasceu pela palavra de ativação detectada no computador do dono (nunca áudio: o modelo e a pontuação);
--  · `voice_calls.untrusted_turn_at`: a última fala final do dono trazia conteúdo citado de fora (aspas, link, "a página diz…"). Enquanto
--    estiver marcada, as ferramentas de PROPOSTA da voz recusam (INV-004); a próxima fala sem citação a limpa. Fica fora da tupla imutável
--    do `voice_calls_guard` de propósito (muda a cada fala), e continua impossível depois de encerrada;
--  · `voice_confirmations.decision` passa a aceitar `undo`: o `undo_last` por voz usa a MESMA prova de fala do `decide` (INV-026).

INSERT INTO event_types (type, added_in) VALUES ('voice.wake', '0037');

ALTER TABLE voice_calls ADD COLUMN untrusted_turn_at timestamptz;

ALTER TABLE voice_confirmations DROP CONSTRAINT voice_confirmations_decision_check;
ALTER TABLE voice_confirmations ADD CONSTRAINT voice_confirmations_decision_check
  CHECK (decision IN ('approve', 'reject', 'defer', 'undo'));
