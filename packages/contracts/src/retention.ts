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
export const RetentionDraftRequest = strict({ flow: RetentionFlow });
export type RetentionDraftRequest = z.infer<typeof RetentionDraftRequest>;

export const RetentionDraftAccepted = strict({ requestId: Uuid, flow: RetentionFlow });
export type RetentionDraftAccepted = z.infer<typeof RetentionDraftAccepted>;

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
});
export type RetentionDraftView = z.infer<typeof RetentionDraftView>;

/** `GET /api/retention/drafts`: a versão mais recente de cada fluxo (só as que já existem). */
export const RetentionDraftsResponse = strict({ drafts: z.array(RetentionDraftView).max(8) });
export type RetentionDraftsResponse = z.infer<typeof RetentionDraftsResponse>;

/** `POST /api/retention/drafts/:id/pasted`. */
export const RetentionPastedResponse = strict({ draftId: Uuid, pastedAt: IsoDateTime });
export type RetentionPastedResponse = z.infer<typeof RetentionPastedResponse>;
