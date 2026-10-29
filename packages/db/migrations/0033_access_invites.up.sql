-- 0033 · Convite de primeiro acesso (M11; ADR-051 ponto 2; IMPLEMENTATION.md §11.4 e §17.6; ROADMAP T-1115).
--
-- O convite é um link de uso único que registra a passkey de um aparelho (celular ou notebook). Ele mora na mesma tabela do código de bootstrap
-- (`bootstrap_codes`): é o mesmo segredo de uso único, guardado só como HMAC, com outro prazo e outro formato de entrega (o link, com o segredo no
-- fragmento). `kind` diz qual é, para o Ledger e para a tela. Emitir um invalida os anteriores ainda não usados, de qualquer tipo.
--
-- Eventos: `auth.invite_issued` (sem o segredo) e `auth.passkey_registered` (todo aparelho novo, pelo convite, pelo código ou pela sessão).

ALTER TABLE bootstrap_codes
  ADD COLUMN kind text NOT NULL DEFAULT 'bootstrap_code' CHECK (kind IN ('bootstrap_code', 'invite'));

INSERT INTO event_types (type, added_in) VALUES
  ('auth.invite_issued', '0033'),
  ('auth.passkey_registered', '0033');
