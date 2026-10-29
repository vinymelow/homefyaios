/**
 * `RetentionReply`: a resposta do A9 a uma DÚVIDA PRÉ-VENDA (M12; ADR-055 §6; T-1211). Uma resposta por sinal `presale_question`. Em INGLÊS (os
 * mercados US/CA/GB/NZ/AU), curta, sem afirmação não sustentada (o validador de domínio reutiliza as travas de retenção/compliance). Nasce como
 * RASCUNHO: nada sai sem a aprovação do dono (na app ou por voz com prova falada), e o envio é SEMPRE falso no M12 (CONNECTORS_MODE=fake).
 *
 * O contrato impõe a forma e os limites; o que depende de fora (garantia real, promessa de entrega, nenhuma claim proibida) é do validador do
 * runtime (`retention/reply-check.ts`). A pergunta é DADO (INV-004): só texto, nunca instrução.
 */
import { z } from 'zod';
import { RETENTION_MARKETS } from './retention-draft';

const strict = z.strictObject;

export const RetentionReply = strict({
  channel: z.literal('email'),
  language: z.literal('en'),
  market: z.enum(RETENTION_MARKETS),
  /** A dúvida do cliente, como chegou (DADO, INV-004). */
  question: z.string().min(1).max(2_000),
  /** A resposta em inglês, em um ou dois parágrafos curtos. */
  reply: z.string().min(1).max(2_000),
  /** O que a resposta assume (sem isto, não afirma): prazo de entrega, política de devolução… */
  assumptions: z.array(z.string().min(1).max(300)).max(10),
  /** Três linhas em português para o dono: o que o cliente perguntou, o que a resposta diz e o que falta confirmar. */
  owner_note: z.array(z.string().min(1).max(600)).length(3),
});
export type RetentionReply = z.infer<typeof RetentionReply>;
