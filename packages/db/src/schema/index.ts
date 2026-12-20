/**
 * Esquema Drizzle: tipos de acesso em TypeScript. A FONTE DA VERDADE é o SQL das migrações (ADR-027);
 * o teste `drift.test.ts` compara este arquivo com o banco real e falha se divergirem.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

// --- Ledger ------------------------------------------------------------------------------------
export const eventTypes = pgTable('event_types', {
  type: text('type').primaryKey(),
  schemaVersion: smallint('schema_version').notNull().default(1),
  addedIn: text('added_in').notNull(),
});

export const events = pgTable(
  'events',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    id: uuid('id').notNull().unique(),
    ts: tstz('ts').notNull().defaultNow(),
    type: text('type')
      .notNull()
      .references(() => eventTypes.type),
    schemaVersion: smallint('schema_version').notNull().default(1),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    actor: text('actor').notNull(),
    correlationId: uuid('correlation_id').notNull(),
    causationId: uuid('causation_id'),
    idempotencyKey: text('idempotency_key').unique(),
    payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
  },
  (t) => [
    index('events_subject_idx').on(t.subjectType, t.subjectId, t.seq),
    index('events_type_ts_idx').on(t.type, t.ts),
    index('events_corr_idx').on(t.correlationId, t.seq),
  ],
);

export const eventDispatch = pgTable('event_dispatch', {
  eventSeq: bigint('event_seq', { mode: 'number' })
    .primaryKey()
    .references(() => events.seq),
  dispatchedAt: tstz('dispatched_at').notNull().defaultNow(),
});

export const webhookReceipts = pgTable('webhook_receipts', {
  source: text('source').notNull(),
  deliveryId: text('delivery_id').notNull(),
  topic: text('topic').notNull(),
  receivedAt: tstz('received_at').notNull().defaultNow(),
  eventSeq: bigint('event_seq', { mode: 'number' }).references(() => events.seq),
});

// --- Governança --------------------------------------------------------------------------------
export const proposalStatus = pgEnum('proposal_status', [
  'pending_policy',
  'allowed',
  'awaiting_approval',
  'approved',
  'denied',
  'rejected',
  'expired',
  'executing',
  'executed',
  'failed',
  'rolled_back',
]);

export const proposals = pgTable('proposals', {
  id: uuid('id').primaryKey(),
  runId: uuid('run_id'),
  agentTaskId: uuid('agent_task_id'),
  proposedBy: text('proposed_by').notNull(),
  actionType: text('action_type').notNull(),
  target: jsonb('target').notNull().$type<Record<string, unknown>>(),
  payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
  rationale: text('rationale').notNull(),
  risk: text('risk').notNull().$type<'low' | 'medium' | 'high'>(),
  moneyAtRiskCents: bigint('money_at_risk_cents', { mode: 'number' }).notNull().default(0),
  status: proposalStatus('status').notNull().default('pending_policy'),
  expiresAt: tstz('expires_at').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const policyDecisions = pgTable('policy_decisions', {
  id: uuid('id').primaryKey(),
  proposalId: uuid('proposal_id')
    .notNull()
    .references(() => proposals.id),
  decision: text('decision').notNull().$type<'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY'>(),
  ruleIds: text('rule_ids').array().notNull(),
  policyVersion: text('policy_version').notNull(),
  facts: jsonb('facts').notNull().$type<Record<string, unknown>>(),
  evaluatedAt: tstz('evaluated_at').notNull().defaultNow(),
  /** Quando a política rodou: no pedido, ou na reavaliação com fatos frescos da aprovação (§9.4). */
  moment: text('moment').notNull().default('request').$type<'request' | 'approval'>(),
  /** A frase em português do motor (por que decidiu assim). */
  reason: text('reason').notNull().default(''),
  /** As condições que não valeram (fato, operador, esperado, observado). */
  failed: jsonb('failed')
    .notNull()
    .default(sql`'[]'::jsonb`)
    .$type<Record<string, unknown>[]>(),
});

export const approvals = pgTable('approvals', {
  id: uuid('id').primaryKey(),
  proposalId: uuid('proposal_id')
    .notNull()
    .unique()
    .references(() => proposals.id),
  shortCode: integer('short_code')
    .notNull()
    .unique()
    .default(sql`nextval('approval_code_seq')`),
  requestedAt: tstz('requested_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
  decision: text('decision').$type<'approve' | 'reject' | 'defer'>(),
  decidedAt: tstz('decided_at'),
  decidedVia: text('decided_via').$type<'whatsapp' | 'jarvis' | 'voice'>(),
  note: text('note'),
  /** Os números marcados no cartão dos concorrentes (D-20); `null` nos demais cartões. */
  selection: jsonb('selection').$type<number[]>(),
});

export const actions = pgTable('actions', {
  id: uuid('id').primaryKey(),
  proposalId: uuid('proposal_id')
    .notNull()
    .unique()
    .references(() => proposals.id),
  executor: text('executor').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  status: text('status').notNull().$type<'started' | 'succeeded' | 'failed' | 'rolled_back'>(),
  request: jsonb('request').notNull().$type<Record<string, unknown>>(),
  response: jsonb('response').$type<Record<string, unknown>>(),
  externalRef: text('external_ref'),
  rollback: jsonb('rollback').$type<Record<string, unknown>>(),
  startedAt: tstz('started_at').notNull().defaultNow(),
  finishedAt: tstz('finished_at'),
  error: text('error'),
});

export const limits = pgTable('limits', {
  key: text('key').primaryKey(),
  value: numeric('value', { mode: 'number' }).notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const autonomyLevels = pgTable('autonomy_levels', {
  actionType: text('action_type').primaryKey(),
  level: smallint('level').notNull(),
  unlockedAt: tstz('unlocked_at'),
  unlockedBy: text('unlocked_by'),
  evidence: jsonb('evidence').$type<Record<string, unknown>>(),
});

export const killswitch = pgTable('killswitch', {
  id: smallint('id').primaryKey(),
  level: smallint('level').notNull().default(0).$type<0 | 1 | 2 | 3>(),
  changedAt: tstz('changed_at').notNull().defaultNow(),
  changedBy: text('changed_by').notNull(),
  reason: text('reason'),
});

// --- Identidade --------------------------------------------------------------------------------
export const operator = pgTable('operator', {
  id: smallint('id').primaryKey(),
  displayName: text('display_name').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const passkeys = pgTable('passkeys', {
  id: uuid('id').primaryKey(),
  operatorId: smallint('operator_id')
    .notNull()
    .references(() => operator.id),
  credentialId: bytea('credential_id').notNull().unique(),
  publicKey: bytea('public_key').notNull(),
  counter: bigint('counter', { mode: 'number' }).notNull().default(0),
  transports: text('transports')
    .array()
    .notNull()
    .default(sql`'{}'`),
  deviceType: text('device_type').notNull().$type<'singleDevice' | 'multiDevice'>(),
  backedUp: boolean('backed_up').notNull(),
  label: text('label'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  lastUsedAt: tstz('last_used_at'),
  revokedAt: tstz('revoked_at'),
  /** M13 (ADR-056): o RP ID da origem em que a passkey nasceu. `null` = de antes da migração 0040: vale na origem primária. */
  rpId: text('rp_id'),
});

/** M13 (ADR-056; migração 0040): os e-mails que podem passar pelo portão Google do domínio. Vazia de origem: ninguém entra (INV-011). */
export const accessAllowedEmails = pgTable('access_allowed_emails', {
  email: text('email').primaryKey(),
  addedAt: tstz('added_at').notNull().defaultNow(),
  /** Remover é marcar (nada se apaga). Ativo = `removedAt` nulo. */
  removedAt: tstz('removed_at'),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  operatorId: smallint('operator_id')
    .notNull()
    .references(() => operator.id),
  tokenHash: bytea('token_hash').notNull().unique(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  lastSeenAt: tstz('last_seen_at').notNull().defaultNow(),
  absoluteExpiresAt: tstz('absolute_expires_at').notNull(),
  lastStrongAt: tstz('last_strong_at'),
  userAgent: text('user_agent'),
  ip: text('ip'),
  revokedAt: tstz('revoked_at'),
});

export const bootstrapCodes = pgTable('bootstrap_codes', {
  id: uuid('id').primaryKey(),
  codeHash: bytea('code_hash').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
  usedAt: tstz('used_at'),
  /** M11 (T-1115): o código digitado do `alfred bootstrap` ou o link de convite de primeiro acesso. */
  kind: text('kind').notNull().default('bootstrap_code').$type<'bootstrap_code' | 'invite'>(),
});

export const webauthnChallenges = pgTable('webauthn_challenges', {
  id: uuid('id').primaryKey(),
  purpose: text('purpose').notNull().$type<'register' | 'login' | 'reauth'>(),
  challenge: text('challenge').notNull(),
  sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
  bootstrapCodeId: uuid('bootstrap_code_id').references(() => bootstrapCodes.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
});

export const apiIdempotency = pgTable('api_idempotency', {
  key: text('key').primaryKey(),
  route: text('route').notNull(),
  requestHash: text('request_hash').notNull(),
  status: integer('status').notNull(),
  body: jsonb('body').$type<unknown>(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
});

// --- Catálogo (M1) -----------------------------------------------------------------------------
export const productStage = pgEnum('product_stage', [
  'SUBMITTED',
  'INTAKE',
  'INTELLIGENCE',
  'RESEARCH',
  'STRATEGY',
  'COPY',
  'PAGE_BUILD',
  'AUDIT',
  'REWORK',
  'BLOCKED',
  'STAGED',
  'PUBLISHED',
  'CREATIVE_BRIEF',
  'CREATIVES',
  'CREATIVE_REVIEW',
  'AD_TEST_READY',
  'TESTING',
  'LEARN',
  'SCALING',
  'FATIGUE',
  'PAUSED_STOCK',
  'KILLED',
  'ARCHIVED',
]);

export const suppliers = pgTable('suppliers', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  url: text('url'),
  channel: text('channel'),
  leadTimeDaysMin: integer('lead_time_days_min'),
  leadTimeDaysMax: integer('lead_time_days_max'),
  notes: text('notes'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey(),
    shopifyGid: text('shopify_gid').unique(),
    handle: text('handle'),
    title: text('title').notNull(),
    stage: productStage('stage').notNull(),
    category: text('category'),
    market: text('market').notNull().default('US'),
    sourceUrl: text('source_url'),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    unitCostCents: bigint('unit_cost_cents', { mode: 'number' }),
    shippingCostCents: bigint('shipping_cost_cents', { mode: 'number' }),
    priceCents: bigint('price_cents', { mode: 'number' }),
    regulated: boolean('regulated').notNull().default(false),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
    shopifyStatus: text('shopify_status'),
    productType: text('product_type'),
    vendor: text('vendor'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'`),
    seoTitle: text('seo_title'),
    seoDescription: text('seo_description'),
    hasText: boolean('has_text').notNull().default(false),
    hasHtml: boolean('has_html').notNull().default(false),
    mediaCount: integer('media_count').notNull().default(0),
    contentHash: text('content_hash'),
    shopifyCreatedAt: tstz('shopify_created_at'),
    shopifyUpdatedAt: tstz('shopify_updated_at'),
    syncedAt: tstz('synced_at'),
    removedAt: tstz('removed_at'),
    notes: text('notes'),
  },
  (t) => [index('products_created_idx').on(t.createdAt, t.id)],
);

export const productVariants = pgTable(
  'product_variants',
  {
    shopifyGid: text('shopify_gid').primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    sku: text('sku'),
    title: text('title'),
    priceCents: bigint('price_cents', { mode: 'number' }),
    inventoryQty: integer('inventory_qty'),
    inventoryItemGid: text('inventory_item_gid').unique(),
    syncedAt: tstz('synced_at').notNull(),
    removedAt: tstz('removed_at'),
  },
  (t) => [index('product_variants_product_idx').on(t.productId)],
);

export const shopifySnapshots = pgTable('shopify_snapshots', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  takenAt: tstz('taken_at').notNull().defaultNow(),
  reason: text('reason').notNull(),
  payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
  contentHash: text('content_hash').notNull(),
});

export const catalogSyncs = pgTable('catalog_syncs', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  startedAt: tstz('started_at').notNull().defaultNow(),
  finishedAt: tstz('finished_at'),
  productsSeen: integer('products_seen'),
  created: integer('created'),
  updated: integer('updated'),
  removed: integer('removed'),
  error: text('error'),
  correlationId: uuid('correlation_id').notNull(),
});

export const scheduledRuns = pgTable(
  'scheduled_runs',
  {
    name: text('name').notNull(),
    dueAt: tstz('due_at').notNull(),
    claimedAt: tstz('claimed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.name, t.dueAt] })],
);

// --- Product Engine (M2) -----------------------------------------------------------------------
export const factClass = pgEnum('fact_class', ['FACT', 'INFERENCE', 'CLAIM', 'UNVERIFIED']);

export const playbookVersions = pgTable(
  'playbook_versions',
  {
    playbookId: text('playbook_id').notNull(),
    hash: text('hash').notNull(),
    version: text('version').notNull(),
    definition: jsonb('definition').notNull().$type<Record<string, unknown>>(),
    firstSeenAt: tstz('first_seen_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.playbookId, t.hash] })],
);

export const workflowRuns = pgTable('workflow_runs', {
  id: uuid('id').primaryKey(),
  playbookId: text('playbook_id').notNull(),
  playbookVersion: text('playbook_version').notNull(),
  playbookHash: text('playbook_hash').notNull(),
  subjectType: text('subject_type').notNull(),
  subjectId: text('subject_id').notNull(),
  state: text('state')
    .notNull()
    .$type<'running' | 'waiting' | 'blocked' | 'done' | 'failed' | 'cancelled'>(),
  currentStep: text('current_step'),
  context: jsonb('context')
    .notNull()
    .default(sql`'{}'`)
    .$type<Record<string, unknown>>(),
  blockReason: text('block_reason'),
  correlationId: uuid('correlation_id').notNull(),
  slaDueAt: tstz('sla_due_at'),
  startedAt: tstz('started_at').notNull().defaultNow(),
  endedAt: tstz('ended_at'),
});

export const workflowSteps = pgTable(
  'workflow_steps',
  {
    id: uuid('id').primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => workflowRuns.id),
    stepKey: text('step_key').notNull(),
    attempt: integer('attempt').notNull().default(1),
    seq: integer('seq').notNull(),
    status: text('status')
      .notNull()
      .$type<'queued' | 'running' | 'succeeded' | 'failed' | 'waiting'>(),
    outputArtifact: uuid('output_artifact'),
    outcome: jsonb('outcome').$type<Record<string, unknown>>(),
    error: jsonb('error').$type<Record<string, unknown>>(),
    startedAt: tstz('started_at'),
    endedAt: tstz('ended_at'),
  },
  (t) => [index('workflow_steps_run_idx').on(t.runId, t.seq)],
);

export const agentTasks = pgTable('agent_tasks', {
  id: uuid('id').primaryKey(),
  stepId: uuid('step_id').references(() => workflowSteps.id),
  productId: uuid('product_id').references(() => products.id),
  agent: text('agent').notNull(),
  model: text('model').notNull(),
  promptVersion: text('prompt_version').notNull(),
  input: jsonb('input').notNull().$type<Record<string, unknown>>(),
  output: jsonb('output').$type<Record<string, unknown>>(),
  status: text('status')
    .notNull()
    .$type<'running' | 'succeeded' | 'invalid_output' | 'budget_exceeded' | 'error'>(),
  numTurns: integer('num_turns'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  costUsdMicros: bigint('cost_usd_micros', { mode: 'number' }),
  durationMs: integer('duration_ms'),
  sdkSessionId: text('sdk_session_id'),
  error: text('error'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  finishedAt: tstz('finished_at'),
});

export const artifacts = pgTable('artifacts', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  kind: text('kind')
    .notNull()
    .$type<'intel_brief' | 'evidence_pack' | 'strategy' | 'copy' | 'html' | 'creative_brief'>(),
  version: integer('version').notNull(),
  status: text('status').notNull().$type<'draft' | 'audited' | 'rejected' | 'published'>(),
  content: jsonb('content').$type<unknown>(),
  uri: text('uri'),
  contentHash: text('content_hash').notNull(),
  producedByTask: uuid('produced_by_task').references(() => agentTasks.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const evidence = pgTable('evidence', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id').references(() => products.id),
  kind: text('kind')
    .notNull()
    .$type<'supplier_page' | 'competitor' | 'ad_library' | 'review' | 'shopify_product'>(),
  url: text('url'),
  fetchedAt: tstz('fetched_at').notNull(),
  contentHash: text('content_hash').notNull(),
  extracted: jsonb('extracted').notNull().$type<Record<string, unknown>>(),
  rawUri: text('raw_uri'),
});

export const productFacts = pgTable('product_facts', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  key: text('key').notNull(),
  value: text('value').notNull(),
  unit: text('unit'),
  class: factClass('class').notNull(),
  evidenceId: uuid('evidence_id').references(() => evidence.id),
  verifiedBy: text('verified_by').$type<'operator'>(),
  verifiedAt: tstz('verified_at'),
  supersededBy: uuid('superseded_by'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const copyClaims = pgTable(
  'copy_claims',
  {
    artifactId: uuid('artifact_id')
      .notNull()
      .references(() => artifacts.id),
    claimId: text('claim_id').notNull(),
    text: text('text').notNull(),
    factIds: uuid('fact_ids').array().notNull(),
  },
  (t) => [primaryKey({ columns: [t.artifactId, t.claimId] })],
);

export const costLedger = pgTable('cost_ledger', {
  id: uuid('id').primaryKey(),
  ts: tstz('ts').notNull().defaultNow(),
  provider: text('provider').notNull(),
  kind: text('kind').notNull(),
  units: bigint('units', { mode: 'number' }).notNull().default(0),
  costUsdMicros: bigint('cost_usd_micros', { mode: 'number' }).notNull(),
  productId: uuid('product_id').references(() => products.id),
  refType: text('ref_type'),
  refId: text('ref_id'),
});

// --- Canais com o dono (M4; migração 0013; ADR-039, ADR-040) --------------------------------------------------
export const MESSAGE_KINDS = ['command', 'text', 'card', 'briefing', 'alert', 'reply'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
export const MESSAGE_STATUSES = [
  'received',
  'handled',
  'ignored',
  'queued',
  'sending',
  'sent',
  'failed',
  'skipped',
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export const IGNORED_REASONS = [
  'not_operator',
  'group',
  'from_me',
  'not_text',
  'forwarded',
  'too_old',
  'unverified_sender',
] as const;
export type IgnoredReason = (typeof IGNORED_REASONS)[number];

/** A caixa de entrada e a de saída do WhatsApp (G-76): a entrada é dado, a saída só sai pelo X3. */
export const messages = pgTable('messages', {
  id: uuid('id').primaryKey(),
  channel: text('channel').notNull().$type<'whatsapp'>(),
  direction: text('direction').notNull().$type<'in' | 'out'>(),
  kind: text('kind').notNull().$type<MessageKind>(),
  status: text('status').notNull().$type<MessageStatus>(),
  severity: text('severity').notNull().default('normal').$type<'normal' | 'critical'>(),
  externalId: text('external_id'),
  quotedExternalId: text('quoted_external_id'),
  /** `NULL` nas mensagens ignoradas: o que veio de fora e foi descartado não fica (INV-004). */
  body: text('body'),
  /** O `ParsedCommand` (entrada). */
  parsedCommand: jsonb('parsed_command').$type<Record<string, unknown>>(),
  approvalId: uuid('approval_id').references(() => approvals.id),
  dedupeKey: text('dedupe_key'),
  sendAfter: tstz('send_after'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  ignoredReason: text('ignored_reason').$type<IgnoredReason>(),
  handledNote: text('handled_note'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  sentAt: tstz('sent_at'),
  handledAt: tstz('handled_at'),
});

/** A chamada de voz: o HMAC do token (nunca o token), o encerramento numa só atualização (G-88). */
export const voiceCalls = pgTable('voice_calls', {
  id: uuid('id').primaryKey(),
  externalCallId: text('external_call_id'),
  tokenHash: text('token_hash').notNull().unique(),
  promptHash: text('prompt_hash').notNull(),
  mode: text('mode').notNull().$type<'real' | 'fake'>(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
  endedAt: tstz('ended_at'),
  endedBy: text('ended_by').$type<'client' | 'expired'>(),
  seconds: integer('seconds'),
  costUsdMicros: bigint('cost_usd_micros', { mode: 'number' }),
  /** A última fala do dono trazia conteúdo citado de fora: as ferramentas de proposta recusam nesta vez (0037; INV-004). */
  untrustedTurnAt: tstz('untrusted_turn_at'),
});

/** O anexo do dono (0046; ADR-067): imagem ou vídeo, só-acréscimo, sem nome de arquivo; o tipo é o da assinatura do arquivo. */
export const ownerAttachments = pgTable('owner_attachments', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull().$type<'image' | 'video'>(),
  mime: text('mime').notNull(),
  bytes: integer('bytes').notNull(),
  sha256: text('sha256').notNull().unique(),
  data: bytea('data').notNull(),
  callId: uuid('call_id').references(() => voiceCalls.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A segunda fase do `decide` (e do `undo_last`, 0037) por voz: só vale o que o dono foi ouvido dizendo (G-86). */
export const voiceConfirmations = pgTable('voice_confirmations', {
  id: uuid('id').primaryKey(),
  callId: uuid('call_id')
    .notNull()
    .references(() => voiceCalls.id),
  shortCode: integer('short_code').notNull(),
  decision: text('decision').notNull().$type<'approve' | 'reject' | 'defer' | 'undo'>(),
  phrase: text('phrase').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
  heardAt: tstz('heard_at'),
  consumedAt: tstz('consumed_at'),
});

// --- Criativos UGC (M5; migração 0015; ADR-041) --------------------------------------------------------------------
export const CREATIVE_STATUSES = [
  'planned',
  'requested',
  'generating',
  'generated',
  'checked',
  'in_review',
  'approved',
  'rejected',
  'failed',
  'denied',
  'cancelled',
] as const;
export type CreativeStatus = (typeof CREATIVE_STATUSES)[number];
export const PROVIDER_STATES = ['none', 'submitting', 'submitted', 'succeeded', 'failed'] as const;
export type ProviderState = (typeof PROVIDER_STATES)[number];

/** Um vídeo (um par conceito × gancho num provedor). Três processos escrevem, cada um nas suas colunas (G-114). */
export const creatives = pgTable('creatives', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  runId: uuid('run_id').references(() => workflowRuns.id),
  briefArtifactId: uuid('brief_artifact_id')
    .notNull()
    .references(() => artifacts.id),
  sprintId: text('sprint_id').notNull(),
  conceptId: text('concept_id').notNull(),
  hookId: text('hook_id').notNull(),
  variant: integer('variant').notNull().default(1),
  name: text('name').notNull().unique(),
  angle: text('angle').notNull(),
  format: text('format').notNull(),
  persona: text('persona').notNull(),
  setting: text('setting').notNull(),
  proofType: text('proof_type').notNull(),
  productionMode: text('production_mode')
    .notNull()
    .$type<'REAL_UGC' | 'AI_PRESENTER_DEMO' | 'PRODUCT_DEMO'>(),
  aiGenerated: boolean('ai_generated').notNull(),
  aiDisclosure: boolean('ai_disclosure').notNull(),
  aiLabelApplied: boolean('ai_label_applied').notNull().default(false),
  script: jsonb('script').notNull().$type<Record<string, unknown>>(),
  provider: text('provider').notNull().$type<'kling' | 'veo' | 'dreamina' | 'fake'>(),
  estimateUsdMicros: bigint('estimate_usd_micros', { mode: 'number' }).notNull(),
  clientRef: text('client_ref').notNull().unique(),
  status: text('status').notNull().default('planned').$type<CreativeStatus>(),
  proposalId: uuid('proposal_id')
    .unique()
    .references(() => proposals.id),
  failureCode: text('failure_code'),
  failureMessage: text('failure_message'),
  rejectedBy: text('rejected_by').$type<'checks' | 'auditor' | 'owner'>(),
  providerState: text('provider_state').notNull().default('none').$type<ProviderState>(),
  providerJobId: text('provider_job_id'),
  submitStartedAt: tstz('submit_started_at'),
  submittedAt: tstz('submitted_at'),
  generatedAt: tstz('generated_at'),
  resumes: integer('resumes').notNull().default(0),
  costUsdMicros: bigint('cost_usd_micros', { mode: 'number' }),
  mediaUri: text('media_uri'),
  mediaSha256: text('media_sha256'),
  mediaBytes: bigint('media_bytes', { mode: 'number' }),
  mediaType: text('media_type'),
  media: jsonb('media').$type<Record<string, unknown>>(),
  /** O resultado do `FrameInspector`. No modo falso vem do manifesto do provedor falso (simulação). */
  visual: jsonb('visual').$type<Record<string, unknown>>(),
  /** O que o provedor devolveu além do arquivo. NÃO CONFIÁVEL (INV-004). */
  providerMeta: jsonb('provider_meta').$type<Record<string, unknown>>(),
  checks: jsonb('checks').$type<Record<string, unknown>[]>(),
  checksPassed: boolean('checks_passed'),
  checkedAt: tstz('checked_at'),
  auditTaskId: uuid('audit_task_id').references(() => agentTasks.id),
  auditVerdict: text('audit_verdict').$type<'PASS' | 'REWORK' | 'BLOCK'>(),
  auditIssues: jsonb('audit_issues').$type<Record<string, unknown>[]>(),
  auditedAt: tstz('audited_at'),
  sampled: boolean('sampled'),
  sampleReason: text('sample_reason'),
  reviewDecision: text('review_decision').$type<'approve' | 'reject' | 'appeal'>(),
  reviewReasons: text('review_reasons')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  reviewNote: text('review_note'),
  reviewedAt: tstz('reviewed_at'),
  reviewedVia: text('reviewed_via').$type<'owner' | 'auto'>(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** O histórico das decisões do dono sobre os vídeos: só-acréscimo. */
export const creativeReviews = pgTable('creative_reviews', {
  id: uuid('id').primaryKey(),
  creativeId: uuid('creative_id')
    .notNull()
    .references(() => creatives.id),
  decision: text('decision').notNull().$type<'approve' | 'reject' | 'appeal'>(),
  reasons: text('reasons')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  note: text('note'),
  via: text('via').notNull().default('owner').$type<'owner'>(),
  decidedAt: tstz('decided_at').notNull().defaultNow(),
});

// --- Descoberta de produtos (M5a; migração 0017; ADR-044 §9) --------------------------------------------------------
export const DISCOVERY_BATCH_STATUSES = ['open', 'closed', 'failed'] as const;
export type DiscoveryBatchStatusDb = (typeof DISCOVERY_BATCH_STATUSES)[number];
export const DISCOVERY_CANDIDATE_STATUSES = ['recommended', 'needs_data', 'dismissed'] as const;
export type DiscoveryCandidateStatusDb = (typeof DISCOVERY_CANDIDATE_STATUSES)[number];

/** Um lote de descoberta: nasce `open`, fecha `closed`/`failed`. Só o processo dos agentes escreve (G-154). */
export const discoveryBatches = pgTable(
  'discovery_batches',
  {
    id: uuid('id').primaryKey(),
    source: text('source').notNull().$type<'winninghunter'>(),
    triggerKind: text('trigger_kind').notNull().$type<'weekly' | 'manual'>(),
    status: text('status').notNull().default('open').$type<DiscoveryBatchStatusDb>(),
    openedAt: tstz('opened_at').notNull().defaultNow(),
    closedAt: tstz('closed_at'),
    target: integer('target').notNull(),
    found: integer('found').notNull().default(0),
    recommended: integer('recommended').notNull().default(0),
    shortReason: text('short_reason'),
    correlationId: uuid('correlation_id').notNull(),
  },
  (t) => [index('discovery_batches_recent_idx').on(t.openedAt, t.id)],
);

/** Um candidato com o dossiê (DiscoveryEvidence). Só-acréscimo e imutável: o retrato do que a busca achou (INV-004, INV-006). */
export const discoveryCandidates = pgTable(
  'discovery_candidates',
  {
    id: uuid('id').primaryKey(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => discoveryBatches.id),
    source: text('source').notNull().$type<'winninghunter'>(),
    sourceUrls: text('source_urls').array().notNull(),
    retrievedAt: tstz('retrieved_at').notNull(),
    title: text('title').notNull(),
    evidence: jsonb('evidence').notNull().$type<Record<string, unknown>>(),
    score: integer('score'),
    status: text('status').notNull().$type<DiscoveryCandidateStatusDb>(),
    reason: text('reason').notNull(),
    briefArtifactId: uuid('brief_artifact_id').references(() => artifacts.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
    /** O que o Research (A11) concluiu (0041; ADR-057): resumo, nota e decisão calculadas pelo código. `null` = não avaliado. */
    research: jsonb('research').$type<Record<string, unknown>>(),
    researchScore: integer('research_score'),
    researchDecision: text('research_decision').$type<'PROCEED' | 'INVESTIGATE' | 'STOP'>(),
  },
  (t) => [index('discovery_candidates_batch_idx').on(t.batchId, t.createdAt, t.id)],
);

/** Um ativo da página (imagem, infográfico, GIF) gerado de uma referência real do produto (M5b; ADR-046). Só o X5 escreve o arquivo; nada se apaga. */
export const pageAssets = pgTable(
  'page_assets',
  {
    id: uuid('id').primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    runId: uuid('run_id').references(() => workflowRuns.id),
    copyArtifactId: uuid('copy_artifact_id')
      .notNull()
      .references(() => artifacts.id),
    slot: text('slot').notNull(),
    kind: text('kind').notNull().$type<'image' | 'infographic' | 'gif'>(),
    section: text('section').notNull(),
    purpose: text('purpose').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    alt: text('alt').notNull(),
    variant: text('variant'),
    factIds: uuid('fact_ids').array().notNull(),
    referenceUrl: text('reference_url').notNull(),
    referenceRole: text('reference_role').notNull(),
    textOnImage: text('text_on_image'),
    provenance: text('provenance').notNull().default('ai_generated'),
    angle: text('angle'),
    provider: text('provider').notNull(),
    estimateUsdMicros: bigint('estimate_usd_micros', { mode: 'number' }).notNull(),
    clientRef: text('client_ref').notNull().unique(),
    status: text('status').notNull().default('planned'),
    proposalId: uuid('proposal_id')
      .unique()
      .references(() => proposals.id),
    failureCode: text('failure_code'),
    failureMessage: text('failure_message'),
    submitStartedAt: tstz('submit_started_at'),
    generatedAt: tstz('generated_at'),
    costUsdMicros: bigint('cost_usd_micros', { mode: 'number' }),
    mediaUri: text('media_uri'),
    mediaSha256: text('media_sha256'),
    mediaBytes: bigint('media_bytes', { mode: 'number' }),
    mediaType: text('media_type'),
    mediaWidth: integer('media_width'),
    mediaHeight: integer('media_height'),
    providerMeta: jsonb('provider_meta').$type<Record<string, unknown>>(),
    decidedAt: tstz('decided_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('page_assets_product_idx').on(t.productId, t.createdAt, t.id),
    index('page_assets_open_idx').on(t.status, t.updatedAt),
  ],
);

/** A seleção da porta 1 (G-161): um candidato vira no máximo UM produto. Só-acréscimo e imutável (INV-006, INV-009). */
export const discoverySelections = pgTable('discovery_selections', {
  candidateId: uuid('candidate_id')
    .primaryKey()
    .references(() => discoveryCandidates.id),
  productId: uuid('product_id')
    .notNull()
    .unique()
    .references(() => products.id),
  selectedAt: tstz('selected_at').notNull().defaultNow(),
});

/** A conta de anúncios (M6; migração 0023). Conta fora do dólar só é ingerida com a taxa registrada (ADR-047 ponto 5). */
export const adAccounts = pgTable(
  'ad_accounts',
  {
    id: uuid('id').primaryKey(),
    platform: text('platform').notNull().$type<'meta' | 'tiktok' | 'google'>(),
    externalId: text('external_id').notNull(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    timeZone: text('time_zone').notNull(),
    state: text('state').notNull().$type<'active' | 'disabled' | 'unknown'>(),
    spendCapCents: bigint('spend_cap_cents', { mode: 'number' }),
    ingestible: boolean('ingestible').notNull(),
    lastSyncedAt: tstz('last_synced_at'),
    lastMetricsAt: tstz('last_metrics_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [unique('ad_accounts_platform_external_id_key').on(t.platform, t.externalId)],
);

/** Campanha, conjunto e anúncio. O que o X2 cria nasce PAUSADO (INV-006, gatilho `ad_entities_insert_guard`). */
export const adEntities = pgTable(
  'ad_entities',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => adAccounts.id),
    platform: text('platform').notNull().$type<'meta' | 'tiktok' | 'google'>(),
    level: text('level').notNull().$type<'campaign' | 'adset' | 'ad'>(),
    externalId: text('external_id').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => adEntities.id),
    productId: uuid('product_id').references(() => products.id),
    creativeId: uuid('creative_id').references(() => creatives.id),
    proposalId: uuid('proposal_id').references(() => proposals.id),
    name: text('name').notNull(),
    status: text('status').notNull().$type<'paused' | 'active' | 'archived' | 'unknown'>(),
    dailyBudgetCents: bigint('daily_budget_cents', { mode: 'number' }),
    e1State: text('e1_state'),
    e1StateAt: tstz('e1_state_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('ad_entities_platform_external_id_key').on(t.platform, t.externalId),
    index('ad_entities_account_idx').on(t.accountId, t.level),
  ],
);

/** Uma entidade num dia, só-acréscimo: recoleta com números novos entra como a próxima `revision`. */
export const metricsDaily = pgTable(
  'metrics_daily',
  {
    entityId: uuid('entity_id')
      .notNull()
      .references(() => adEntities.id),
    dayStart: tstz('day_start').notNull(),
    dayLabel: text('day_label').notNull(),
    revision: integer('revision').notNull(),
    dayClosed: boolean('day_closed').notNull(),
    spendCents: bigint('spend_cents', { mode: 'number' }).notNull(),
    impressions: bigint('impressions', { mode: 'number' }).notNull(),
    clicks: bigint('clicks', { mode: 'number' }).notNull(),
    addToCarts: bigint('add_to_carts', { mode: 'number' }).notNull(),
    checkouts: bigint('checkouts', { mode: 'number' }).notNull(),
    purchases: bigint('purchases', { mode: 'number' }).notNull(),
    revenueCents: bigint('revenue_cents', { mode: 'number' }).notNull(),
    frequencyMilli: integer('frequency_milli').notNull(),
    collectedAt: tstz('collected_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.entityId, t.dayStart, t.revision] })],
);

/** O que o E1 TERIA feito (ADR-047 ponto 1): nada aqui executa. */
export const adShadowProposals = pgTable(
  'ad_shadow_proposals',
  {
    id: uuid('id').primaryKey(),
    rule: text('rule').notNull(),
    action: text('action').notNull(),
    entityId: uuid('entity_id')
      .notNull()
      .references(() => adEntities.id),
    productId: uuid('product_id').references(() => products.id),
    fromState: text('from_state').notNull(),
    toState: text('to_state').notNull(),
    facts: jsonb('facts').notNull().$type<Record<string, number>>(),
    summary: text('summary').notNull(),
    windowKey: text('window_key').notNull(),
    firedAt: tstz('fired_at').notNull().defaultNow(),
    answer: text('answer').$type<'agree' | 'disagree' | 'defer'>(),
    answeredAt: tstz('answered_at'),
  },
  (t) => [
    unique('ad_shadow_proposals_rule_entity_window_key').on(t.rule, t.entityId, t.windowKey),
    index('ad_shadow_entity_idx').on(t.entityId, t.firedAt),
  ],
);

/** O cofre (M7; ADR-045): cada versão é só-acréscimo e cifrada para o processo que a usa (`reader`); a API nunca lê o texto cifrado. */
export const credentialVersions = pgTable(
  'credential_versions',
  {
    id: uuid('id').primaryKey(),
    service: text('service').notNull(),
    field: text('field').notNull(),
    reader: text('reader').notNull().$type<'executor' | 'agents' | 'scheduler'>(),
    isWrite: boolean('is_write').notNull(),
    version: integer('version').notNull(),
    keyId: text('key_id').notNull(),
    ephemeralPub: bytea('ephemeral_pub').notNull(),
    nonce: bytea('nonce').notNull(),
    ciphertext: bytea('ciphertext').notNull(),
    last4: text('last4').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    unique('credential_versions_slot_version_key').on(t.service, t.field, t.reader, t.version),
  ],
);

export const credentialRevocations = pgTable('credential_revocations', {
  id: uuid('id').primaryKey(),
  service: text('service').notNull(),
  field: text('field').notNull(),
  revokedAt: tstz('revoked_at').notNull().defaultNow(),
  revokedBy: text('revoked_by').notNull(),
});

export const credentialTests = pgTable('credential_tests', {
  id: uuid('id').primaryKey(),
  service: text('service').notNull(),
  field: text('field').notNull(),
  version: integer('version').notNull(),
  ok: boolean('ok').notNull(),
  message: text('message').notNull(),
  testedAt: tstz('tested_at').notNull().defaultNow(),
});

/** Os relatórios do A8 (M7; G-176): da loja, não de um produto; só-acréscimo; um por tipo e janela. */
export const insightReports = pgTable(
  'insight_reports',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull().$type<'weekly_retro' | 'diagnosis' | 'audit'>(),
    windowKey: text('window_key').notNull(),
    periodFrom: tstz('period_from').notNull(),
    periodTo: tstz('period_to').notNull(),
    headline: text('headline').notNull(),
    contributionCents: bigint('contribution_cents', { mode: 'number' }).notNull(),
    content: jsonb('content').notNull().$type<Record<string, unknown>>(),
    contentHash: text('content_hash').notNull(),
    producedByTask: uuid('produced_by_task').references(() => agentTasks.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('insight_reports_kind_window_key_key').on(t.kind, t.windowKey),
    index('insight_reports_recent_idx').on(t.kind, t.periodTo),
  ],
);

/** Os rascunhos de e-mail do A9 (M7; G-179): da loja, só-acréscimo; uma versão por fluxo a cada pedido. */
export const retentionDrafts = pgTable(
  'retention_drafts',
  {
    id: uuid('id').primaryKey(),
    flow: text('flow')
      .notNull()
      .$type<
        | 'welcome_early_access'
        | 'abandoned_checkout'
        | 'post_purchase_review'
        | 'winback'
        | 'campaign'
      >(),
    version: integer('version').notNull(),
    requestId: uuid('request_id').notNull().unique(),
    /** O tema que o dono pediu (só campanha; migração 0047). */
    brief: text('brief'),
    flowName: text('flow_name').notNull(),
    offerId: text('offer_id'),
    content: jsonb('content').notNull().$type<Record<string, unknown>>(),
    contentHash: text('content_hash').notNull(),
    producedByTask: uuid('produced_by_task').references(() => agentTasks.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('retention_drafts_flow_version_key').on(t.flow, t.version),
    index('retention_drafts_recent_idx').on(t.flow, t.version),
  ],
);

/** O que o executor X3 criou no Klaviyo, em RASCUNHO (T-730; ADR-071; migração 0047). Só-acréscimo; nada agenda nem envia. */
export const retentionKlaviyoDrafts = pgTable('retention_klaviyo_drafts', {
  id: uuid('id').primaryKey(),
  draftId: uuid('draft_id')
    .notNull()
    .unique()
    .references(() => retentionDrafts.id),
  proposalId: uuid('proposal_id')
    .notNull()
    .references(() => proposals.id),
  mode: text('mode').notNull().$type<'real' | 'fake'>(),
  templateIds: text('template_ids').array().notNull(),
  campaignId: text('campaign_id'),
  rollbackRef: text('rollback_ref').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** "Colei no Klaviyo": o registro do que o dono fez fora do Alfred (M7; G-179). Um por rascunho; só-acréscimo. */
export const retentionDraftPastes = pgTable('retention_draft_pastes', {
  id: uuid('id').primaryKey(),
  draftId: uuid('draft_id')
    .notNull()
    .unique()
    .references(() => retentionDrafts.id),
  pastedAt: tstz('pasted_at').notNull().defaultNow(),
});

/**
 * Sinais da loja na Retenção (M12; ADR-055 §6; migração 0039): cadastro, carrinho abandonado, dúvida pré-venda, pagamento recusado, rastreio,
 * cancelamento. Sem PII crua (`subjectRef` é opaco). Só-acréscimo.
 */
export const storeSignals = pgTable(
  'store_signals',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind')
      .notNull()
      .$type<
        | 'newsletter_signup'
        | 'checkout_abandoned'
        | 'presale_question'
        | 'payment_declined'
        | 'fulfillment_update'
        | 'order_cancelled'
      >(),
    source: text('source').notNull().$type<'shopify' | 'klaviyo' | 'helpdesk'>(),
    subjectRef: text('subject_ref').notNull(),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'`)
      .$type<Record<string, unknown>>(),
    eventSeq: bigint('event_seq', { mode: 'number' }),
    receivedAt: tstz('received_at').notNull().defaultNow(),
  },
  (t) => [index('store_signals_kind_idx').on(t.kind, t.receivedAt)],
);

/** O rascunho de resposta a uma dúvida pré-venda (M12; ADR-055 §6). Um por sinal; nada é enviado sem a aprovação do dono. Só-acréscimo. */
export const retentionReplyDrafts = pgTable('retention_reply_drafts', {
  id: uuid('id').primaryKey(),
  signalId: uuid('signal_id')
    .notNull()
    .unique()
    .references(() => storeSignals.id),
  market: text('market').notNull().$type<'US' | 'CA' | 'GB' | 'NZ' | 'AU'>(),
  content: jsonb('content').notNull().$type<Record<string, unknown>>(),
  contentHash: text('content_hash').notNull(),
  producedByTask: uuid('produced_by_task').references(() => agentTasks.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** O envio (FALSO, CONNECTORS_MODE=fake) de uma resposta, depois da aprovação do dono. Um por rascunho; só-acréscimo. */
export const retentionReplySends = pgTable('retention_reply_sends', {
  id: uuid('id').primaryKey(),
  replyId: uuid('reply_id')
    .notNull()
    .unique()
    .references(() => retentionReplyDrafts.id),
  rollbackRef: text('rollback_ref').notNull(),
  sentAt: tstz('sent_at').notNull().defaultNow(),
});

/** A ligação post → produto que o dono faz no Jarvis (M15; ADR-073; migração 0048). Uma por post; desligar é `active = false`, nunca apagar. */
export const socialPostLinks = pgTable(
  'social_post_links',
  {
    id: uuid('id').primaryKey(),
    platform: text('platform').notNull().$type<'instagram' | 'facebook'>(),
    postId: text('post_id').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    active: boolean('active').notNull().default(true),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [unique().on(t.platform, t.postId)],
);

/** O espelho dos posts publicados na Página e no Instagram (ADR-074; migração 0048). O agendador lê e grava; nada é apagado. */
export const socialPosts = pgTable(
  'social_posts',
  {
    platform: text('platform').notNull().$type<'instagram' | 'facebook'>(),
    postId: text('post_id').notNull(),
    permalink: text('permalink'),
    caption: text('caption').notNull().default(''),
    mediaKind: text('media_kind')
      .notNull()
      .$type<'reel' | 'video' | 'image' | 'carousel' | 'text'>(),
    publishedAt: tstz('published_at').notNull(),
    firstSeenAt: tstz('first_seen_at').notNull().defaultNow(),
    syncedAt: tstz('synced_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.platform, t.postId] })],
);

/** Os comentários que casaram com a palavra (M15; ADR-073; migração 0048). Só os ids; sem texto nem autor (INV-004). Só-acréscimo. */
export const socialComments = pgTable(
  'social_comments',
  {
    id: uuid('id').primaryKey(),
    platform: text('platform').notNull().$type<'instagram' | 'facebook'>(),
    commentId: text('comment_id').notNull(),
    postId: text('post_id').notNull(),
    adId: text('ad_id'),
    commentedAt: tstz('commented_at').notNull(),
    receivedAt: tstz('received_at').notNull().defaultNow(),
  },
  (t) => [unique().on(t.platform, t.commentId)],
);

/** A resposta privada que o X3 mandou (M15; ADR-073; migração 0048). Uma por comentário; só-acréscimo. */
export const socialCommentReplies = pgTable('social_comment_replies', {
  id: uuid('id').primaryKey(),
  commentId: uuid('comment_id')
    .notNull()
    .unique()
    .references(() => socialComments.id),
  proposalId: uuid('proposal_id')
    .notNull()
    .references(() => proposals.id),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  source: text('source').notNull().$type<'post' | 'ad'>(),
  mode: text('mode').notNull().$type<'real' | 'fake'>(),
  messageId: text('message_id'),
  rollbackRef: text('rollback_ref').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** "Aprovar ou Ajustar" (M12; ADR-055 §3; migração 0038): cada "Ajustar" de uma entrega, para a média de "certo de primeira". Só-acréscimo. */
export const deliveryAdjustments = pgTable(
  'delivery_adjustments',
  {
    id: uuid('id').primaryKey(),
    line: text('line').notNull(),
    agent: text('agent'),
    department: text('department')
      .notNull()
      .$type<
        | 'research'
        | 'generate_1'
        | 'page_builder'
        | 'generate_2'
        | 'ads_test'
        | 'ads_scale'
        | 'retention'
      >(),
    productId: uuid('product_id').references(() => products.id),
    round: integer('round').notNull(),
    feedbackId: uuid('feedback_id')
      .notNull()
      .references(() => ownerFeedback.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('delivery_adjustments_dept_idx').on(t.department, t.createdAt),
    index('delivery_adjustments_line_idx').on(t.line, t.createdAt),
    index('delivery_adjustments_feedback_idx').on(t.feedbackId),
  ],
);

// --- Aprendizado e estúdio de agentes (M11; ADR-049; migração 0029) ----------------------------------------------

/** "Reportar falha": o que o dono disse sobre uma entrega. Só-acréscimo. */
export const ownerFeedback = pgTable(
  'owner_feedback',
  {
    id: uuid('id').primaryKey(),
    targetKind: text('target_kind')
      .notNull()
      .$type<
        'artifact' | 'creative' | 'page_asset' | 'insight_report' | 'retention_draft' | 'agent_task'
      >(),
    targetId: uuid('target_id').notNull(),
    agent: text('agent'),
    productId: uuid('product_id').references(() => products.id),
    text: text('text').notNull(),
    channel: text('channel').notNull().$type<'whatsapp' | 'jarvis' | 'voice'>(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('owner_feedback_target_idx').on(t.targetKind, t.targetId, t.createdAt)],
);

/** Uma revisão de agente proposta (o `AgentRevision`); o estado está em `agent_revision_decisions`. Só-acréscimo. */
export const agentRevisions = pgTable(
  'agent_revisions',
  {
    id: uuid('id').primaryKey(),
    agent: text('agent').notNull(),
    kind: text('kind').notNull().$type<'lesson' | 'edit' | 'create' | 'disable' | 'enable'>(),
    scope: text('scope').notNull().$type<'product' | 'category' | 'agent' | 'all'>(),
    scopeRef: text('scope_ref'),
    paths: text('paths')
      .array()
      .notNull()
      .default(sql`'{}'`),
    content: jsonb('content').notNull().$type<Record<string, unknown>>(),
    contentHash: text('content_hash').notNull(),
    feedbackId: uuid('feedback_id').references(() => ownerFeedback.id),
    revertsRevisionId: uuid('reverts_revision_id').references((): AnyPgColumn => agentRevisions.id),
    producedByTask: uuid('produced_by_task').references(() => agentTasks.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('agent_revisions_agent_idx').on(t.agent, t.createdAt)],
);

/** Aplicada ou rejeitada: uma decisão por revisão. A camada do carregador são as `applied`, na ordem de `decided_at`. */
export const agentRevisionDecisions = pgTable('agent_revision_decisions', {
  id: uuid('id').primaryKey(),
  revisionId: uuid('revision_id')
    .notNull()
    .unique()
    .references(() => agentRevisions.id),
  decision: text('decision').notNull().$type<'applied' | 'rejected'>(),
  reason: text('reason').notNull().$type<'owner' | 'regression'>(),
  channel: text('channel').$type<'whatsapp' | 'jarvis' | 'voice'>(),
  decidedAt: tstz('decided_at').notNull().defaultNow(),
});

/** Os casos de regressão de cada lição aplicada (ADR-049 §5). Só-acréscimo. */
export const agentEvalCases = pgTable(
  'agent_eval_cases',
  {
    id: uuid('id').primaryKey(),
    agent: text('agent').notNull(),
    revisionId: uuid('revision_id')
      .notNull()
      .unique()
      .references(() => agentRevisions.id),
    input: text('input').notNull(),
    mustNot: text('must_not').notNull(),
    expected: text('expected').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('agent_eval_cases_agent_idx').on(t.agent, t.createdAt)],
);

/** Agentes criados pela tela e desativados (o estado é a última linha do agente; sem linha, ativo). Só-acréscimo. */
export const agentRegistry = pgTable('agent_registry', {
  id: uuid('id').primaryKey(),
  agent: text('agent').notNull(),
  action: text('action').notNull().$type<'created' | 'disabled' | 'enabled'>(),
  slug: text('slug'),
  outputContract: text('output_contract').$type<'AgentNote' | 'AgentProposal'>(),
  revisionId: uuid('revision_id')
    .notNull()
    .unique()
    .references(() => agentRevisions.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** O que falta em código, para o agente de código (o `BuildRequest` do Instrutor). Só-acréscimo. */
export const buildRequests = pgTable(
  'build_requests',
  {
    id: uuid('id').primaryKey(),
    agent: text('agent'),
    origin: text('origin').notNull().$type<'change_request' | 'feedback' | 'refused_revision'>(),
    title: text('title').notNull(),
    content: jsonb('content').notNull().$type<Record<string, unknown>>(),
    contentHash: text('content_hash').notNull(),
    feedbackId: uuid('feedback_id').references(() => ownerFeedback.id),
    producedByTask: uuid('produced_by_task').references(() => agentTasks.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('build_requests_recent_idx').on(t.createdAt)],
);

/** A Dreamina pelo Jarvis (M11; ADR-050): o pedido do dono (a API grava) e o que o executor fez com ele. Sem sessão, token nem código de dispositivo. */
export const dreaminaRequests = pgTable(
  'dreamina_requests',
  {
    id: uuid('id').primaryKey(),
    action: text('action').notNull().$type<'login' | 'switch' | 'test' | 'logout'>(),
    status: text('status')
      .notNull()
      .default('queued')
      .$type<'queued' | 'awaiting_owner' | 'connected' | 'tested' | 'disconnected' | 'failed'>(),
    verificationUri: text('verification_uri'),
    userCode: text('user_code'),
    codeExpiresAt: tstz('code_expires_at'),
    ok: boolean('ok'),
    message: text('message'),
    accountName: text('account_name'),
    accountCredits: bigint('account_credits', { mode: 'number' }),
    creditsExpireAt: tstz('credits_expire_at'),
    accountCheckedAt: tstz('account_checked_at'),
    requestedAt: tstz('requested_at').notNull().defaultNow(),
    startedAt: tstz('started_at'),
    finishedAt: tstz('finished_at'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('dreamina_requests_recent_idx').on(t.requestedAt, t.id)],
);

/** Atualizar pela interface (M11; ADR-051): o pedido do dono (a API grava) e o que o `alfred-updater` fez com ele. */
export const systemUpdateRequests = pgTable(
  'system_update_requests',
  {
    id: uuid('id').primaryKey(),
    fromVersion: text('from_version').notNull(),
    targetVersion: text('target_version').notNull(),
    status: text('status')
      .notNull()
      .default('queued')
      .$type<'queued' | 'running' | 'updated' | 'rolled_back' | 'failed' | 'expired'>(),
    phase: text('phase').$type<'backup' | 'pull' | 'migrate' | 'up' | 'health' | 'rollback'>(),
    backupRef: text('backup_ref'),
    message: text('message'),
    requestedAt: tstz('requested_at').notNull().defaultNow(),
    startedAt: tstz('started_at'),
    finishedAt: tstz('finished_at'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('system_update_requests_recent_idx').on(t.requestedAt, t.id)],
);

/** A saúde da VPS lida pelo `alfred-updater` (M11; ADR-051 ponto 3): só-acréscimo. */
export const systemHealthSamples = pgTable(
  'system_health_samples',
  {
    id: uuid('id').primaryKey(),
    sampledAt: tstz('sampled_at').notNull().defaultNow(),
    currentVersion: text('current_version').notNull(),
    availableVersion: text('available_version'),
    cpuPct: numeric('cpu_pct', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    memUsedBytes: bigint('mem_used_bytes', { mode: 'number' }).notNull(),
    memTotalBytes: bigint('mem_total_bytes', { mode: 'number' }).notNull(),
    diskUsedBytes: bigint('disk_used_bytes', { mode: 'number' }).notNull(),
    diskTotalBytes: bigint('disk_total_bytes', { mode: 'number' }).notNull(),
    processes: jsonb('processes').notNull().$type<{ name: string; state: string }[]>(),
    lastBackupRef: text('last_backup_ref'),
    lastBackupAt: tstz('last_backup_at'),
    lastBackupBytes: bigint('last_backup_bytes', { mode: 'number' }),
  },
  (t) => [index('system_health_samples_recent_idx').on(t.sampledAt)],
);

/** "Verificar agora" (0042; G-203): o pedido do dono para o updater reler o canal de versões; `seenVersion` nulo = não conseguiu conferir. */
export const systemChannelChecks = pgTable(
  'system_channel_checks',
  {
    id: uuid('id').primaryKey(),
    requestedAt: tstz('requested_at').notNull().defaultNow(),
    doneAt: tstz('done_at'),
    seenVersion: text('seen_version'),
  },
  (t) => [index('system_channel_checks_recent_idx').on(t.requestedAt, t.id)],
);

/** O estado de cada integração em cada processo (M11; ADR-053; migração 0036). Escrita só pela função `report_process_integrations()`. */
export const processIntegrations = pgTable(
  'process_integrations',
  {
    process: text('process').notNull(),
    integration: text('integration').notNull(),
    state: text('state').notNull(),
    simulated: boolean('simulated').notNull(),
    missing: text('missing')
      .array()
      .notNull()
      .default(sql`'{}'`),
    detail: text('detail'),
    startedAt: tstz('started_at').notNull(),
    loadedAt: tstz('loaded_at').notNull().defaultNow(),
    reloads: integer('reloads').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.process, t.integration] })],
);

/** Todas as tabelas de domínio descritas aqui (o teste de deriva percorre esta lista). */
export const allTables = {
  eventTypes,
  events,
  eventDispatch,
  webhookReceipts,
  proposals,
  policyDecisions,
  approvals,
  actions,
  limits,
  autonomyLevels,
  killswitch,
  operator,
  passkeys,
  accessAllowedEmails,
  sessions,
  bootstrapCodes,
  webauthnChallenges,
  apiIdempotency,
  suppliers,
  products,
  productVariants,
  shopifySnapshots,
  catalogSyncs,
  scheduledRuns,
  playbookVersions,
  workflowRuns,
  workflowSteps,
  agentTasks,
  artifacts,
  evidence,
  productFacts,
  copyClaims,
  costLedger,
  messages,
  voiceCalls,
  voiceConfirmations,
  ownerAttachments,
  creatives,
  creativeReviews,
  discoveryBatches,
  discoveryCandidates,
  discoverySelections,
  pageAssets,
  adAccounts,
  adEntities,
  metricsDaily,
  adShadowProposals,
  credentialVersions,
  credentialRevocations,
  credentialTests,
  insightReports,
  retentionDrafts,
  retentionDraftPastes,
  storeSignals,
  retentionReplyDrafts,
  retentionReplySends,
  retentionKlaviyoDrafts,
  socialPostLinks,
  socialPosts,
  socialComments,
  socialCommentReplies,
  deliveryAdjustments,
  ownerFeedback,
  agentRevisions,
  agentRevisionDecisions,
  agentEvalCases,
  agentRegistry,
  buildRequests,
  dreaminaRequests,
  systemUpdateRequests,
  systemHealthSamples,
  systemChannelChecks,
  processIntegrations,
};
