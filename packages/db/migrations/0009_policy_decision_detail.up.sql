-- Detalhe da decisão da política (M2-g; ADR-033, RECONCILIATION G-46).
--
-- `policy_decisions.facts` guarda os NÚMEROS exatos que decidiram (§5.4). O cartão de aprovação do Jarvis também precisa
-- dizer POR QUE a política decidiu assim e QUAIS condições falharam (§13.3), e isso não se recalcula depois: os fatos de
-- agora não são os de então. Então a explicação é gravada junto, na mesma linha imutável.
--
--   moment  quando a política rodou: `request` (a proposta chegou) ou `approval` (reavaliação, com fatos frescos, no instante
--           em que o dono aprova, §9.4). Cada proposta tem no máximo uma decisão de cada momento.
--   reason  a frase em português que o motor devolveu (`Decision.reason`).
--   failed  as condições que não valeram (`Decision.failed`): fato, operador, esperado e observado.
--
-- Expandir sem quebrar ninguém: as três colunas têm padrão, então quem insere sem elas (testes antigos) continua funcionando.
ALTER TABLE policy_decisions
  ADD COLUMN moment text    NOT NULL DEFAULT 'request' CHECK (moment IN ('request', 'approval')),
  ADD COLUMN reason text    NOT NULL DEFAULT '',
  ADD COLUMN failed jsonb   NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(failed) = 'array');

-- Defesa em profundidade da idempotência do motor: mesmo que dois workers corram, a proposta não ganha duas decisões
-- do mesmo momento. (A trava de linha da proposta e a checagem de status já impedem; o índice garante.)
CREATE UNIQUE INDEX policy_decisions_one_per_moment ON policy_decisions (proposal_id, moment);
