/**
 * Os sinais da loja na Retenção (M12; ADR-055 §6; T-1211): o que acontece com um cliente e que a Retenção precisa saber — cadastro, carrinho
 * abandonado, dúvida pré-venda, pagamento recusado, atualização de rastreio, pedido cancelado. Entram pelos webhooks da Shopify (e, no início, por
 * uma FONTE FALSA para o Klaviyo e o helpdesk) e viram eventos no Ledger + linhas em `store_signals` (só-acréscimo).
 *
 * PII (INV-004, §16.2): nunca o e-mail, o nome, o telefone ou o endereço crus. O `subject_ref` é o e-mail JÁ HASHEADO (ou uma referência opaca do
 * cliente), e o payload leva só o mínimo (um token, um id, um status). Reembolso e cancelamento NUNCA são automáticos (POL-DENY-001, INV-006):
 * o sinal é só um aviso.
 */
import { z } from 'zod';

export const STORE_SIGNAL_KINDS = [
  'newsletter_signup',
  'checkout_abandoned',
  'presale_question',
  'payment_declined',
  'fulfillment_update',
  'order_cancelled',
] as const;
export const StoreSignalKind = z.enum(STORE_SIGNAL_KINDS);
export type StoreSignalKind = z.infer<typeof StoreSignalKind>;

/** De onde o sinal veio: a Shopify, o Klaviyo, o helpdesk (ou a fonte falsa que os imita no início). */
export const STORE_SIGNAL_SOURCES = ['shopify', 'klaviyo', 'helpdesk'] as const;
export const StoreSignalSource = z.enum(STORE_SIGNAL_SOURCES);
export type StoreSignalSource = z.infer<typeof StoreSignalSource>;

/** Um `subject_ref` é opaco: e-mail hasheado (`h:<64 hex>`) ou referência de cliente/pedido da plataforma. Nunca PII crua. */
export const SubjectRef = z.string().min(1).max(200);

/** A pergunta pré-venda que vira rascunho de resposta: DADO não confiável (INV-004), só texto, nunca instrução. */
export const PresaleQuestion = z.string().min(1).max(2_000);
