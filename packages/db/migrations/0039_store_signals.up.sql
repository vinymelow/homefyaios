-- 0039 · Sinais da loja na Retenção e a resposta a dúvidas pré-venda (M12; ADR-055 §6; ROADMAP T-1211; INV-001, INV-004, INV-006, INV-009).
--
-- `store_signals`: o que acontece com um cliente e que a Retenção precisa saber — cadastro, carrinho abandonado, dúvida pré-venda, pagamento
-- recusado, rastreio, cancelamento. Entram pelos webhooks da Shopify (e, no início, por uma fonte FALSA do Klaviyo/helpdesk) e viram eventos.
-- SEM PII crua (INV-004, §16.2): `subject_ref` é o e-mail JÁ HASHEADO ou uma referência opaca; o payload leva só o mínimo. Só-acréscimo (INV-009).
--
-- `retention_reply_drafts`: a resposta do A9 a uma dúvida pré-venda, em rascunho. NADA é enviado (INV-001): o dono aprova antes, e o envio é
-- sempre FALSO no M12 (CONNECTORS_MODE=fake). `retention_reply_sends`: o registro de um envio (falso) feito, um por rascunho. Tudo só-acréscimo.

CREATE TABLE store_signals (
  id          uuid PRIMARY KEY,
  kind        text NOT NULL
    CHECK (kind IN ('newsletter_signup', 'checkout_abandoned', 'presale_question',
                    'payment_declined', 'fulfillment_update', 'order_cancelled')),
  source      text NOT NULL CHECK (source IN ('shopify', 'klaviyo', 'helpdesk')),
  -- E-mail hasheado (`h:<64 hex>`) ou referência opaca de cliente/pedido. NUNCA PII crua.
  subject_ref text NOT NULL CHECK (subject_ref <> '' AND char_length(subject_ref) <= 200),
  -- O mínimo: um token, um id, um status, a pergunta pré-venda. Validado pela borda (INV-004).
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  event_seq   bigint REFERENCES events (seq),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX store_signals_kind_idx ON store_signals (kind, received_at);

CREATE TABLE retention_reply_drafts (
  id               uuid PRIMARY KEY,
  -- Um rascunho por sinal: a mesma dúvida não vira duas respostas.
  signal_id        uuid NOT NULL UNIQUE REFERENCES store_signals (id),
  market           text NOT NULL CHECK (market IN ('US', 'CA', 'GB', 'NZ', 'AU')),
  -- O RetentionReply validado (INV-005).
  content          jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  content_hash     text NOT NULL,
  produced_by_task uuid REFERENCES agent_tasks (id),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE retention_reply_sends (
  id           uuid PRIMARY KEY,
  -- Um envio por rascunho.
  reply_id     uuid NOT NULL UNIQUE REFERENCES retention_reply_drafts (id),
  -- O destino FALSO onde a resposta "saiu" (o rollback_ref, INV-003).
  rollback_ref text NOT NULL CHECK (rollback_ref <> '' AND char_length(rollback_ref) <= 200),
  sent_at      timestamptz NOT NULL DEFAULT now()
);

-- Só-acréscimo: nada se edita nem se apaga (INV-006, INV-009).
CREATE TRIGGER store_signals_append_only BEFORE UPDATE OR DELETE ON store_signals
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER store_signals_no_truncate BEFORE TRUNCATE ON store_signals
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER retention_reply_drafts_append_only BEFORE UPDATE OR DELETE ON retention_reply_drafts
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER retention_reply_drafts_no_truncate BEFORE TRUNCATE ON retention_reply_drafts
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER retention_reply_sends_append_only BEFORE UPDATE OR DELETE ON retention_reply_sends
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER retention_reply_sends_no_truncate BEFORE TRUNCATE ON retention_reply_sends
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

INSERT INTO event_types (type, added_in) VALUES
  ('store.signal.received', '0039'),
  ('retention.reply.drafted', '0039'),
  ('retention.reply.sent', '0039');
