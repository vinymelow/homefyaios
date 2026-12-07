/**
 * Os rascunhos de e-mail do A9 como a tela os lê (M7; T-723; AGENTS-MANUAL §14; G-179). Uma VISTA do `RetentionDraft` mais o que o Alfred sabe
 * (versão, quando foi colado no Klaviyo). Fora do índice principal, como `insights`: o Jarvis importa `@homefy/contracts/retention` só na
 * rota do E-mail, então nada disto entra no JavaScript da primeira carga (INV-023).
 */
import { z } from 'zod';
import { RetentionEmail, RetentionFlow, RetentionMarket } from './agents/retention-draft';
import { IsoDateTime, Uuid } from './primitives';

const strict = z.strictObject;

export { RETENTION_FLOWS, RetentionFlow } from './agents/retention-draft';

/** `POST /api/retention/drafts`: o dono pede um rascunho novo de UM fluxo (o A9 escreve a versão seguinte). */
export const RetentionDraftRequest = strict({
  flow: RetentionFlow,
  /** O tema que o dono quer na campanha (T-729): obrigatório para `campaign`, proibido nos fluxos. Texto do dono, nunca de fora. */
  brief: z.string().trim().min(3).max(500).optional(),
}).refine((r) => (r.flow === 'campaign') === (r.brief !== undefined), {
  message: 'a campanha precisa do tema (brief); os fluxos não levam tema',
  path: ['brief'],
});
export type RetentionDraftRequest = z.infer<typeof RetentionDraftRequest>;

export const RetentionDraftAccepted = strict({ requestId: Uuid, flow: RetentionFlow });
export type RetentionDraftAccepted = z.infer<typeof RetentionDraftAccepted>;

/** O estado do rascunho no Klaviyo: o cartão espera o dono, o executor criou, ou falhou (a frase é do Alfred, nunca do Klaviyo). */
export const KlaviyoDraftStatus = strict({
  state: z.enum(['awaiting_approval', 'creating', 'created', 'failed']),
  proposalId: Uuid,
  /** O id da campanha no Klaviyo (só campanha, depois de criada). */
  campaignId: z.string().min(1).max(64).nullable(),
  templateIds: z.array(z.string().min(1).max(64)).max(6),
  mode: z.enum(['real', 'fake']).nullable(),
  error: z.string().min(1).max(300).nullable(),
});
export type KlaviyoDraftStatus = z.infer<typeof KlaviyoDraftStatus>;

export const RetentionDraftView = strict({
  id: Uuid,
  flow: RetentionFlow,
  version: z.number().int().min(1).safe(),
  createdAt: IsoDateTime,
  flowName: z.string().min(1).max(160),
  trigger: z.string().min(1).max(600),
  markets: z.array(RetentionMarket).min(1).max(5),
  exclusions: z.array(z.string().min(1).max(600)).max(10),
  emails: z.array(RetentionEmail).min(1).max(6),
  offerId: z.string().min(1).max(80).nullable(),
  assumptions: z.array(z.string().min(1).max(600)).max(10),
  /** Exatamente três linhas em português: o que é, quando vai e o que fazer no Klaviyo. */
  ownerNote: z.array(z.string().min(1).max(600)).length(3),
  /** Quando o dono marcou "colei no Klaviyo", ou `null`. */
  pastedAt: IsoDateTime.nullable(),
  /** O tema que o dono pediu (só campanha), ou `null`. */
  brief: z.string().min(1).max(500).nullable(),
  /** O rascunho no Klaviyo (T-730): `null` = nunca pedido. Criado SÓ como rascunho; enviar e agendar são do dono, no Klaviyo. */
  klaviyo: KlaviyoDraftStatus.nullable(),
});
export type RetentionDraftView = z.infer<typeof RetentionDraftView>;

/** `GET /api/retention/drafts`: a versão mais recente de cada fluxo (só as que já existem). */
export const RetentionDraftsResponse = strict({ drafts: z.array(RetentionDraftView).max(10) });
export type RetentionDraftsResponse = z.infer<typeof RetentionDraftsResponse>;

/** `POST /api/retention/drafts/:id/pasted`. */
export const RetentionPastedResponse = strict({ draftId: Uuid, pastedAt: IsoDateTime });
export type RetentionPastedResponse = z.infer<typeof RetentionPastedResponse>;

/** `POST /api/retention/drafts/:id/klaviyo`: abre (ou devolve) o cartão que cria o rascunho no Klaviyo. */
export const RetentionKlaviyoRequested = strict({ draftId: Uuid, proposalId: Uuid });
export type RetentionKlaviyoRequested = z.infer<typeof RetentionKlaviyoRequested>;
