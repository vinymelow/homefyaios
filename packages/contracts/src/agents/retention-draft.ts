/**
 * `RetentionDraft`: a saída do A9, Redator de Retenção (AGENTS-MANUAL §14; ROADMAP T-720; RECONCILIATION G-179). UM fluxo de e-mail do Klaviyo
 * por tarefa, com todos os e-mails dele. Só e-mail e só inglês (decisão do dono, 23/10/2026): não há canal SMS no contrato, então um rascunho
 * de SMS nem é válido. Os mercados são fixos no arquivo de parâmetros (`knowledge/ops/retention.yaml`), não aqui.
 *
 * O contrato impõe o que dá para conferir sem ler o conteúdo: a forma, os limites de tamanho e que o `owner_note` tem três linhas. O que
 * depende de fora (oferta ativa, urgência, promessa de entrega, variáveis do Klaviyo, rodapé, número de e-mails do fluxo) é do validador de
 * domínio do runtime (`retention/draft-check.ts`), que lê os parâmetros do arquivo.
 */
import { z } from 'zod';

const strict = z.strictObject;
const Text = z.string().min(1).max(600);

export const RETENTION_FLOWS = [
  'welcome_early_access',
  'abandoned_checkout',
  'post_purchase_review',
  'winback',
  // Uma campanha avulsa (newsletter) de UM e-mail, sobre o tema que o dono pediu (T-729; RECONCILIATION C-23, Q-34a): vira rascunho no Klaviyo.
  'campaign',
] as const;
export const RetentionFlow = z.enum(RETENTION_FLOWS);
export type RetentionFlow = z.infer<typeof RetentionFlow>;

/** ISO 3166-1 alfa-2 (o Reino Unido é `GB`). */
export const RETENTION_MARKETS = ['US', 'CA', 'GB', 'NZ', 'AU'] as const;
export const RetentionMarket = z.enum(RETENTION_MARKETS);
export type RetentionMarket = z.infer<typeof RetentionMarket>;

export const EMAIL_BLOCK_TYPES = ['hero', 'text', 'product', 'button', 'faq', 'footer'] as const;

export const EmailBlock = strict({
  type: z.enum(EMAIL_BLOCK_TYPES),
  content: z.string().min(1).max(2_000),
});

export const RetentionEmail = strict({
  /** 1 a N, na ordem do fluxo. */
  position: z.number().int().min(1).max(8),
  /** O nome interno no Klaviyo, para o dono achar a mensagem (`Welcome 1 - Hello`). */
  name: z.string().min(1).max(120),
  /** Horas desde o gatilho (primeiro e-mail) ou desde o e-mail anterior. */
  wait_hours: z
    .number()
    .int()
    .min(0)
    .max(24 * 120),
  /** Em palavras, quem NÃO recebe esta mensagem (`ainda não comprou`). */
  send_condition: z.string().min(1).max(300),
  subject: z.string().min(1).max(120),
  preview: z.string().min(1).max(200),
  body_blocks: z.array(EmailBlock).min(3).max(14),
  cta: strict({ label: z.string().min(1).max(40), url_placeholder: z.string().min(1).max(200) }),
  /** A versão em texto simples (o Klaviyo a exige junto do HTML). */
  plain_text: z.string().min(1).max(6_000),
});

export const RetentionDraft = strict({
  channel: z.literal('email'),
  flow: RetentionFlow,
  /** O nome do fluxo no Klaviyo (`Homefy | Abandoned Checkout (EN)`). */
  flow_name: z.string().min(1).max(160),
  /** O gatilho em palavras, como o dono o configura no Klaviyo. */
  trigger: Text,
  markets: z.array(RetentionMarket).min(1).max(5),
  language: z.literal('en'),
  exclusions: z.array(Text).max(10),
  emails: z.array(RetentionEmail).min(1).max(6),
  /** A oferta de `offers/active.yaml` que o fluxo usa, ou `null` (sem oferta ativa não há desconto nem urgência). */
  offer_id: z.string().min(1).max(80).nullable(),
  assumptions: z.array(Text).max(10),
  /** Exatamente três linhas em português para o dono: o que é, quando vai e o que ele faz no Klaviyo. */
  owner_note: z.array(Text).length(3),
});
export type RetentionDraft = z.infer<typeof RetentionDraft>;
export type RetentionEmail = z.infer<typeof RetentionEmail>;
