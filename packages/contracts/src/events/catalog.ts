/**
 * Catálogo de eventos (IMPLEMENTATION.md §6.3, 35 tipos da V1 e os que cada marco acrescenta): o idioma do Ledger.
 *
 * Adicionar um tipo exige, no MESMO pull request: (1) o schema do payload aqui, com um exemplo;
 * (2) a linha na tabela da §6.3; (3) uma migração que insere o tipo em `event_types`. Três testes fecham o
 * ciclo: este catálogo × a tabela do documento × o banco (INV-005).
 *
 * Os payloads são `strictObject`: campo desconhecido é erro. Mudar um contrato exige nova `schemaVersion`.
 */
import { z } from 'zod';
import { AdLevel, E1Rule, E1State, ShadowAction, ShadowAnswer } from '../ads';
import {
  AgentId,
  Cents,
  Channel,
  IsoDate,
  IsoDateTime,
  KillswitchLevel,
  MicroUsd,
  ModelAlias,
  NonNegativeCents,
  Platform,
  ProductStage,
  Risk,
  ShopifyGid,
  SourceMode,
  Uuid,
} from '../primitives';
import {
  CheckId,
  CreativeFailureCode,
  ReviewReason,
  ReviewRequiredReason,
  VideoProviderId,
} from '../creatives';

export const SUBJECT_TYPES = [
  'product',
  'order',
  'inventory_item',
  'catalog',
  'agent_task',
  'artifact',
  'proposal',
  'approval',
  'action',
  'creative',
  'ad_entity',
  'metrics',
  'rule',
  'killswitch',
  'limit',
  'message',
  'component',
  'briefing',
  'voice_call',
  'discovery_batch',
  'page_asset',
  'credential',
  'insight_report',
  'retention_draft',
  'owner_feedback',
  'agent_revision',
  'agent',
  'build_request',
] as const;
export const SubjectType = z.enum(SUBJECT_TYPES);
export type SubjectType = z.infer<typeof SubjectType>;

export interface EventDef<S extends z.ZodType = z.ZodType> {
  /** Schema do payload (estrito). */
  payload: S;
  /** Tipos de assunto (`subject.type`) com que este evento pode ser emitido. */
  subjects: readonly SubjectType[];
  /** Atores representativos que o emitem; ao menos um precisa ser permitido a algum papel do banco. */
  actors: readonly string[];
  /** Quem consome (informativo; o roteamento real está em `subscriptions.ts` da Alfred). */
  consumers: readonly string[];
  /** Payload válido de exemplo: base do teste de ida e volta. */
  example: z.input<S>;
}

const defineEvent = <S extends z.ZodType>(def: EventDef<S>): EventDef<S> => def;
const strict = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);

const Executor = z.enum(['X1', 'X2', 'X3', 'X4', 'X5']);
/** Todo agente pode assinar os eventos do runtime (`agent.task.*`, `artifact.created`); o banco confere o papel que emite. */
const AGENT_ACTORS = ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'].map(
  (id) => `agent:${id}`,
);
/**
 * Um agente nos eventos do aprendizado (M11): os do pacote (`A0` a `A9`), o Instrutor (`A10`) e os criados pela tela (`U01` a `U99`). Mesma
 * forma de `RevisableAgentId` (`agents/agent-revision.ts`), repetida aqui para o índice principal não carregar os contratos de agente (INV-023).
 */
const LearningAgent = z.string().regex(/^(A([0-9]|10)|U(0[1-9]|[1-9][0-9]))$/);
const RevisionKind = z.enum(['lesson', 'edit', 'create', 'disable']);
const RevisionScope = z.enum(['product', 'category', 'agent', 'all']);
const ProposalAction = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
const Component = z.string().min(1).max(60);

const AuditIssue = strict({
  ruleId: z.string().min(1),
  check: z.string().regex(/^C(10|[1-9])$/),
  severity: z.enum(['low', 'medium', 'high', 'block']),
  location: z.string().min(1),
  quote: z.string().max(200).optional(),
  fix: z.string().min(1),
});

const AdRef = strict({
  platform: Platform,
  externalId: z.string().min(1),
  level: z.enum(['campaign', 'adset', 'ad']),
});

const ids = {
  product: 'gid://shopify/Product/9001',
  order: 'gid://shopify/Order/5001',
  corr: '019a0000-0000-7000-8000-000000000001',
};

/**
 * Por que o orquestrador recusa um pedido do dono (`run.control_requested`): a execução não existe, é de outro produto, já
 * terminou, não está bloqueada, parou pelo teto de custo (repetir gastaria de novo) ou não há o que repetir.
 */
export const RUN_CONTROL_REFUSALS = [
  'unknown_run',
  'wrong_product',
  'not_active',
  'not_blocked',
  'cost_cap',
  'nothing_to_retry',
] as const;
export type RunControlRefusal = (typeof RUN_CONTROL_REFUSALS)[number];

export const EVENTS = {
  // --- Shopify (webhooks, atores: shopify) --------------------------------------------------------
  'shopify.product.created': defineEvent({
    payload: strict({
      gid: ShopifyGid('Product'),
      updatedAt: IsoDateTime,
      webhookId: z.string().min(1),
    }),
    subjects: ['product'],
    actors: ['shopify'],
    consumers: ['sincronizador de catálogo'],
    example: { gid: ids.product, updatedAt: '2026-10-10T12:00:00Z', webhookId: 'wh-1' },
  }),
  'shopify.product.updated': defineEvent({
    payload: strict({
      gid: ShopifyGid('Product'),
      updatedAt: IsoDateTime,
      webhookId: z.string().min(1),
    }),
    subjects: ['product'],
    actors: ['shopify'],
    consumers: ['sincronizador de catálogo'],
    example: { gid: ids.product, updatedAt: '2026-10-10T12:05:00Z', webhookId: 'wh-2' },
  }),
  'shopify.order.paid': defineEvent({
    payload: strict({
      orderGid: ShopifyGid('Order'),
      // Sem nome, e-mail, telefone ou endereço do cliente: o Alfred guarda o mínimo (§16.2).
      lines: z
        .array(
          strict({
            variantGid: ShopifyGid('ProductVariant'),
            quantity: z.number().int().positive(),
            unitPriceCents: NonNegativeCents,
          }),
        )
        .min(1),
      totalCents: NonNegativeCents,
    }),
    subjects: ['order'],
    actors: ['shopify'],
    consumers: ['métricas', 'E2', 'X4'],
    example: {
      orderGid: ids.order,
      lines: [
        { variantGid: 'gid://shopify/ProductVariant/7001', quantity: 2, unitPriceCents: 2499 },
      ],
      totalCents: 4998,
    },
  }),
  'shopify.refund.created': defineEvent({
    payload: strict({ orderGid: ShopifyGid('Order'), amountCents: NonNegativeCents }),
    subjects: ['order'],
    actors: ['shopify'],
    consumers: ['E2', 'A8'],
    example: { orderGid: ids.order, amountCents: 1500 },
  }),
  'shopify.inventory.updated': defineEvent({
    payload: strict({ inventoryItemGid: ShopifyGid('InventoryItem'), available: z.number().int() }),
    subjects: ['inventory_item'],
    actors: ['shopify'],
    consumers: ['E2'],
    example: { inventoryItemGid: 'gid://shopify/InventoryItem/3001', available: 42 },
  }),

  // --- Catálogo e produto -------------------------------------------------------------------------
  'catalog.synced': defineEvent({
    payload: strict({
      productsTotal: z.number().int().min(0),
      diff: strict({
        created: z.number().int().min(0),
        updated: z.number().int().min(0),
        removed: z.number().int().min(0),
      }),
    }),
    subjects: ['catalog'],
    actors: ['system'],
    consumers: ['Jarvis'],
    example: { productsTotal: 68, diff: { created: 0, updated: 2, removed: 0 } },
  }),
  'product.submitted': defineEvent({
    payload: strict({
      sourceUrl: z.url(),
      supplier: z.string().min(1),
      market: z.string().min(2).max(8),
      notes: z.string().max(2000),
      unitCostCents: NonNegativeCents.nullable(),
      /**
       * Como o candidato entrou (M5a, ADR-044): `owner_submission` é o link que o dono mandou (o modo de hoje); `proactive_discovery`
       * é a descoberta semanal. Obrigatório: todo emissor o informa (o link grava `owner_submission`; o lote, `proactive_discovery`).
       * O ator `system` emite os de descoberta.
       */
      sourceMode: SourceMode,
      /**
       * Os metadados da descoberta, quando `sourceMode = proactive_discovery`: a fonte, as URLs consultadas (dado não confiável,
       * INV-004) e quando. `null` no modo link. A busca paga é feita pelo lote, sob o teto `research.*` (Q-19, 21/10/2026).
       */
      discovery: strict({
        source: z.enum(['winninghunter']),
        sourceUrls: z.array(z.url()).min(1).max(20),
        retrievedAt: IsoDateTime,
      }).nullable(),
    }),
    subjects: ['product'],
    actors: ['operator', 'system'],
    consumers: ['orquestrador'],
    example: {
      sourceUrl: 'https://supplier.example/item/1',
      supplier: 'cj',
      market: 'US',
      notes: 'herói do Q4',
      unitCostCents: 620,
      sourceMode: 'owner_submission',
      discovery: null,
    },
  }),
  'product.stage.changed': defineEvent({
    payload: strict({ from: ProductStage.nullable(), to: ProductStage, reason: z.string().min(1) }),
    subjects: ['product'],
    actors: ['system'],
    consumers: ['Jarvis', 'SLA'],
    example: { from: 'SUBMITTED', to: 'INTAKE', reason: 'playbook PLB-SALES-001 iniciado' },
  }),

  // --- Descoberta de produtos (M5a; ADR-044 §9; D-25, Q-19) ---------------------------------------
  // O lote semanal (domingo) procura winners no WinningHunter e traz ~10 candidatos recomendados, cada um com o dossiê
  // (api/discovery.ts). O trabalho roda no processo dos agentes (a credencial de leitura do WH só existe lá, G-154), então o
  // ator é `agent:A1` — é o A1 em modo de descoberta (T-521). O assunto é o lote (`discovery_batch`); a busca é sob o teto
  // `research.*` e o crédito do plano basic (INV-011: sem crédito, lote menor com motivo).
  'discovery.batch.opened': defineEvent({
    payload: strict({
      source: z.enum(['winninghunter']),
      trigger: z.enum(['weekly', 'manual']),
      /** O alvo do lote (quantos produtos mirar; o semanal é 10). */
      target: z.number().int().min(1).max(100),
    }),
    subjects: ['discovery_batch'],
    actors: ['agent:A1'],
    consumers: ['Jarvis'],
    example: { source: 'winninghunter', trigger: 'weekly', target: 10 },
  }),
  'discovery.candidate.found': defineEvent({
    payload: strict({
      candidateId: Uuid,
      title: z.string().min(1).max(200),
      /** O que o A1 concluiu: entra na lista (`recommended`), espera um dado (`needs_data`) ou fica fora (`dismissed`). */
      status: z.enum(['recommended', 'needs_data', 'dismissed']),
      /** A nota 0-100 do A1, ou `null` se parou antes de pontuar (falta de dado). */
      score: z.number().int().min(0).max(100).nullable(),
      /** Em uma linha, pt-BR (G-153): por que recomendado, o que falta, ou por que fora. */
      reason: z.string().min(1).max(300),
    }),
    subjects: ['discovery_batch'],
    actors: ['agent:A1'],
    consumers: ['Jarvis'],
    example: {
      candidateId: ids.corr,
      title: 'Collapsible Silicone Colander',
      status: 'recommended',
      score: 82,
      reason: 'Anúncio há 73 dias, página com prova social e garantia; nota 82.',
    },
  }),
  'discovery.batch.closed': defineEvent({
    payload: strict({
      /** `closed` completou (ou entregou o lote menor); `failed` a fonte caiu antes de qualquer candidato. */
      status: z.enum(['closed', 'failed']),
      /** Quantos candidatos a busca achou (depois da deduplicação). */
      found: z.number().int().min(0),
      /** Quantos viraram recomendação. */
      recommended: z.number().int().min(0),
      /** "Lote menor com o motivo" quando o crédito/cota acabou ou a fonte falhou (§6.5); `null` quando completou. */
      shortReason: z.string().min(1).max(300).nullable(),
    }),
    subjects: ['discovery_batch'],
    actors: ['agent:A1'],
    consumers: ['Jarvis'],
    example: { status: 'closed', found: 12, recommended: 10, shortReason: null },
  }),

  // A porta 1 (G-161): o dono escolhe quais candidatos seguem. Cada um vira um produto (`product.submitted`, modo `proactive_discovery`) e abre o
  // fluxo de venda; este evento registra a escolha. Quem escolhe é o dono (`operator`), pelo Jarvis.
  'discovery.candidate.selected': defineEvent({
    payload: strict({
      candidateId: Uuid,
      /** O produto que nasceu do candidato. */
      productId: Uuid,
      title: z.string().min(1).max(200),
      /** O custo unitário que o dono informou ao escolher (o candidato não o traz); `null` = ainda falta (o A1 devolve `NEEDS_DATA`). */
      unitCostCents: NonNegativeCents.nullable(),
    }),
    subjects: ['discovery_batch'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: {
      candidateId: ids.corr,
      productId: ids.corr,
      title: 'Collapsible Silicone Colander',
      unitCostCents: 610,
    },
  }),

  // --- Ativos da página (M5b; ADR-046 pontos 3, 6 e 9) -------------------------------------------------------
  // O motor `page.produce_assets` (scheduler, `system`) planeja um ativo por item do roteiro visual que tem referência real; o X5 (executor) o gera
  // e o guarda; a porta dos ativos decide quais entram na página. Dinheiro em micro-dólares inteiros (INV-010).
  'page.asset.planned': defineEvent({
    payload: strict({
      assetId: Uuid,
      slot: z.string().regex(/^v[1-9][0-9]?$/),
      kind: z.enum(['image', 'infographic', 'gif']),
      estimateUsdMicros: MicroUsd,
    }),
    subjects: ['page_asset'],
    actors: ['system'],
    consumers: ['Jarvis'],
    example: { assetId: ids.corr, slot: 'v1', kind: 'image', estimateUsdMicros: 40_000 },
  }),
  'page.asset.generated': defineEvent({
    payload: strict({ assetId: Uuid, costUsdMicros: MicroUsd, bytes: z.number().int().min(1) }),
    subjects: ['page_asset'],
    actors: ['executor:X5'],
    consumers: ['Jarvis', 'motor dos ativos'],
    example: { assetId: ids.corr, costUsdMicros: 40_000, bytes: 52_000 },
  }),
  'page.asset.failed': defineEvent({
    payload: strict({ code: z.string().min(1).max(40), message: z.string().min(1).max(500) }),
    subjects: ['page_asset'],
    actors: ['executor:X5', 'system'],
    consumers: ['Jarvis'],
    example: { code: 'provider_unavailable', message: 'O provedor de imagem está fora do ar.' },
  }),
  'page.assets.approved': defineEvent({
    payload: strict({
      copyArtifactId: Uuid,
      /** Os ativos que o dono marcou (entram na página); os outros ficam rejeitados. */
      approvedAssetIds: z.array(Uuid).max(8),
      rejectedAssetIds: z.array(Uuid).max(8),
    }),
    subjects: ['product'],
    actors: ['system'],
    consumers: ['A4', 'Jarvis'],
    example: { copyArtifactId: ids.corr, approvedAssetIds: [ids.corr], rejectedAssetIds: [] },
  }),

  // O dono manda cancelar ou repetir uma execução bloqueada (§11.2). O comando é um evento para ficar no Ledger e para o
  // orquestrador ser o único a mexer na execução e no estágio do produto (ADR-033).
  'run.control_requested': defineEvent({
    payload: strict({
      runId: Uuid,
      command: z.enum(['cancel', 'retry']),
      note: z.string().max(500),
    }),
    subjects: ['product'],
    actors: ['operator'],
    consumers: ['orquestrador'],
    example: { runId: ids.corr, command: 'retry', note: 'confirmei o peso com o fornecedor' },
  }),

  // O orquestrador respondeu ao pedido do dono: cumpriu (a execução foi cancelada ou refeita) ou recusou, e diz por quê. Sem
  // este evento um pedido recusado, ou um cancelamento de execução que já estava BLOCKED (o estágio não muda), não deixaria nada
  // no Ledger nem na tela: o dono ficaria olhando "pedido enviado" para sempre (G-62).
  'run.control_resolved': defineEvent({
    payload: strict({
      runId: Uuid,
      command: z.enum(['cancel', 'retry']),
      /** `true`: o orquestrador cumpriu o pedido. `false`: recusou, e `reason` diz por quê. */
      applied: z.boolean(),
      reason: z.enum(RUN_CONTROL_REFUSALS).nullable(),
    }),
    subjects: ['product'],
    actors: ['system'],
    consumers: ['Jarvis'],
    example: { runId: ids.corr, command: 'cancel', applied: true, reason: null },
  }),

  // O dono confirma um fato do produto no Jarvis (§13.2, aba Fatos): "isto é verdade". Um fato não se edita, ele é substituído
  // (G-30); o evento registra quem confirmou o quê, para a pergunta "por que a página afirma isto?" ter resposta (G-52).
  'fact.verified': defineEvent({
    payload: strict({
      factId: Uuid,
      replacedFactId: Uuid,
      key: z.string().min(1).max(120),
      fromClass: z.enum(['FACT', 'INFERENCE', 'CLAIM', 'UNVERIFIED']),
    }),
    subjects: ['product'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: {
      factId: ids.corr,
      replacedFactId: ids.corr,
      key: 'dimensions.width',
      fromClass: 'INFERENCE',
    },
  }),

  // --- Agentes ------------------------------------------------------------------------------------
  'agent.task.started': defineEvent({
    payload: strict({ taskId: Uuid, agent: AgentId, model: ModelAlias }),
    subjects: ['agent_task'],
    actors: AGENT_ACTORS,
    consumers: ['Jarvis'],
    example: { taskId: ids.corr, agent: 'A1', model: 'sonnet' },
  }),
  'agent.task.finished': defineEvent({
    payload: strict({
      taskId: Uuid,
      agent: AgentId,
      model: ModelAlias,
      status: z.enum(['succeeded', 'invalid_output', 'budget_exceeded', 'error']),
      costUsdMicros: MicroUsd,
    }),
    subjects: ['agent_task'],
    actors: AGENT_ACTORS,
    consumers: ['Jarvis', 'orquestrador', 'custos'],
    example: {
      taskId: ids.corr,
      agent: 'A1',
      model: 'sonnet',
      status: 'succeeded',
      costUsdMicros: 84_500,
    },
  }),
  'artifact.created': defineEvent({
    payload: strict({
      kind: z.enum([
        'intel_brief',
        'evidence_pack',
        'strategy',
        'copy',
        'html',
        'creative_brief',
        'ad_plan',
      ]),
      version: z.number().int().positive(),
      artifactId: Uuid,
    }),
    subjects: ['artifact'],
    actors: AGENT_ACTORS,
    consumers: ['orquestrador'],
    example: { kind: 'copy', version: 1, artifactId: ids.corr },
  }),
  'audit.verdict': defineEvent({
    payload: strict({
      verdict: z.enum(['PASS', 'REWORK', 'BLOCK']),
      issues: z.array(AuditIssue),
      artifactId: Uuid,
    }),
    subjects: ['artifact'],
    actors: ['agent:A5'],
    consumers: ['orquestrador'],
    example: {
      verdict: 'BLOCK',
      issues: [
        {
          ruleId: 'C3',
          check: 'C3',
          severity: 'block',
          location: 'vendor',
          quote: 'Only 18 left in stock!',
          fix: 'Voltar o vendor para "Homefy"',
        },
      ],
      artifactId: ids.corr,
    },
  }),

  // --- Propostas, política e aprovações -----------------------------------------------------------
  'proposal.created': defineEvent({
    payload: strict({ proposalId: Uuid, actionType: ProposalAction, risk: Risk }),
    subjects: ['proposal'],
    // `system`: o orquestrador (sem LLM) propõe o passo `proposal` de um playbook (ADR-033).
    actors: [...AGENT_ACTORS, 'engine:E1', 'engine:E2', 'operator', 'system'],
    consumers: ['motor de políticas'],
    example: { proposalId: ids.corr, actionType: 'shopify.publish_page', risk: 'low' },
  }),
  'policy.decided': defineEvent({
    payload: strict({
      proposalId: Uuid,
      decision: z.enum(['ALLOW', 'REQUIRE_APPROVAL', 'DENY']),
      ruleIds: z.array(z.string().min(1)).min(1),
    }),
    subjects: ['proposal'],
    actors: ['engine:E3'],
    consumers: ['executor', 'aprovações'],
    example: { proposalId: ids.corr, decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-PUBLISH-001'] },
  }),
  'approval.requested': defineEvent({
    payload: strict({
      proposalId: Uuid,
      shortCode: z.number().int().positive(),
      expiresAt: IsoDateTime,
      channels: z.array(Channel).min(1),
    }),
    subjects: ['approval'],
    actors: ['system'],
    consumers: ['WhatsApp', 'Jarvis'],
    example: {
      proposalId: ids.corr,
      shortCode: 214,
      expiresAt: '2026-10-10T20:00:00Z',
      channels: ['whatsapp', 'jarvis'],
    },
  }),
  'approval.decided': defineEvent({
    payload: strict({
      proposalId: Uuid,
      shortCode: z.number().int().positive(),
      decision: z.enum(['approve', 'reject', 'defer']),
      via: Channel,
    }),
    subjects: ['approval'],
    actors: ['operator'],
    consumers: ['executor'],
    example: { proposalId: ids.corr, shortCode: 214, decision: 'approve', via: 'jarvis' },
  }),
  'approval.expired': defineEvent({
    payload: strict({ proposalId: Uuid, shortCode: z.number().int().positive() }),
    subjects: ['approval'],
    actors: ['system'],
    consumers: ['orquestrador'],
    example: { proposalId: ids.corr, shortCode: 214 },
  }),

  // --- Execução (executores) ----------------------------------------------------------------------
  'action.started': defineEvent({
    payload: strict({ actionId: Uuid, proposalId: Uuid, executor: Executor }),
    subjects: ['action'],
    actors: ['executor:X1', 'executor:X2', 'executor:X5'],
    consumers: ['Jarvis'],
    example: { actionId: ids.corr, proposalId: ids.corr, executor: 'X1' },
  }),
  'action.succeeded': defineEvent({
    payload: strict({ actionId: Uuid, externalRef: z.string().nullable() }),
    subjects: ['action'],
    actors: ['executor:X1', 'executor:X2', 'executor:X5'],
    consumers: ['orquestrador', 'Jarvis'],
    example: { actionId: ids.corr, externalRef: ids.product },
  }),
  'action.failed': defineEvent({
    payload: strict({ actionId: Uuid, error: z.string().min(1).max(1000) }),
    subjects: ['action'],
    actors: ['executor:X1', 'executor:X2', 'executor:X5'],
    consumers: ['orquestrador', 'Jarvis'],
    example: { actionId: ids.corr, error: 'Shopify userErrors: título inválido' },
  }),
  'action.rolled_back': defineEvent({
    payload: strict({ actionId: Uuid, snapshotId: z.string().min(1) }),
    subjects: ['action'],
    actors: ['executor:X1'],
    consumers: ['Jarvis'],
    example: { actionId: ids.corr, snapshotId: ids.corr },
  }),
  'page.published': defineEvent({
    payload: strict({ productId: Uuid, artifactId: Uuid, snapshotId: z.string().min(1) }),
    subjects: ['product'],
    actors: ['executor:X1'],
    consumers: ['orquestrador'],
    example: { productId: ids.corr, artifactId: ids.corr, snapshotId: ids.corr },
  }),
  // --- Criativos (M5; ADR-041) ----------------------------------------------------------------------------------
  'creatives.requested': defineEvent({
    payload: strict({
      /** `owner`: o dono pediu no Jarvis; `auto`: o início automático depois de publicar (desligado por padrão, G-107). */
      source: z.enum(['owner', 'auto']),
      /** Quem gera: um provedor numa rodada normal, dois no bake-off (ADR-041 ponto 5). */
      providers: z.array(VideoProviderId).min(1).max(2),
      note: z.string().max(500).nullable(),
    }),
    subjects: ['product'],
    actors: ['operator', 'system'],
    consumers: ['orquestrador'],
    example: { source: 'owner', providers: ['kling'], note: null },
  }),
  'creative.planned': defineEvent({
    payload: strict({
      /** O nome do vídeo: `{produto}_{conceito}_{gancho}_v{n}`. */
      name: z.string().min(1).max(120),
      conceptId: z.string().min(1).max(8),
      hookId: z.string().min(1).max(8),
      provider: VideoProviderId,
      estimateUsdMicros: MicroUsd,
    }),
    subjects: ['creative'],
    actors: ['system'],
    consumers: ['Jarvis'],
    example: {
      name: 'rack-geladeira_c1_h1_v1',
      conceptId: 'c1',
      hookId: 'h1',
      provider: 'kling',
      estimateUsdMicros: 1_260_000,
    },
  }),
  'creative.ready': defineEvent({
    // G-102: o custo de IA é em micro-dólares (INV-010), como em `agent.task.finished`.
    payload: strict({ creativeId: Uuid, costUsdMicros: MicroUsd }),
    subjects: ['creative'],
    actors: ['executor:X5'],
    consumers: ['A5', 'motor de criativos'],
    example: { creativeId: ids.corr, costUsdMicros: 1_260_000 },
  }),
  'creative.checked': defineEvent({
    payload: strict({
      passed: z.boolean(),
      failed: z.array(CheckId).max(11),
      unknown: z.array(CheckId).max(11),
    }),
    subjects: ['creative'],
    actors: ['system'],
    consumers: ['motor de criativos', 'Jarvis'],
    example: { passed: false, failed: ['CK-ASPECT'], unknown: [] },
  }),
  'creative.audited': defineEvent({
    payload: strict({
      verdict: z.enum(['PASS', 'REWORK', 'BLOCK']),
      issueCount: z.number().int().min(0),
      taskId: Uuid,
    }),
    subjects: ['creative'],
    actors: ['system'],
    consumers: ['motor de criativos', 'Jarvis'],
    example: { verdict: 'PASS', issueCount: 0, taskId: ids.corr },
  }),
  'creative.reviewed': defineEvent({
    payload: strict({
      decision: z.enum(['approved', 'rejected', 'appealed']),
      /** `owner`: o dono decidiu; `auto`: passou sem amostra (G-109). */
      via: z.enum(['owner', 'auto']),
      reasons: z.array(ReviewReason).max(5),
      /** Por que foi para a revisão (`first_in_category`, `sampled`...); `null` na aprovação automática e no recurso. */
      requiredReason: ReviewRequiredReason.nullable(),
    }),
    subjects: ['creative'],
    actors: ['operator', 'system'],
    consumers: ['Jarvis', 'avaliação do A6'],
    example: {
      decision: 'rejected',
      via: 'owner',
      reasons: ['wrong_product'],
      requiredReason: 'sampled',
    },
  }),
  'creative.failed': defineEvent({
    payload: strict({
      code: CreativeFailureCode,
      /** A frase em português para o dono. */
      message: z.string().min(1).max(500),
    }),
    subjects: ['creative'],
    actors: ['executor:X5', 'system'],
    consumers: ['orquestrador', 'Jarvis'],
    example: {
      code: 'generation_failed',
      message: 'O provedor não conseguiu gerar este vídeo.',
    },
  }),
  'ad.created_paused': defineEvent({
    payload: AdRef,
    subjects: ['ad_entity'],
    actors: ['executor:X2'],
    consumers: ['E1', 'Jarvis'],
    example: { platform: 'meta', externalId: '120210000000001', level: 'adset' },
  }),
  'ad.activated': defineEvent({
    payload: AdRef,
    subjects: ['ad_entity'],
    actors: ['executor:X2'],
    consumers: ['E1', 'Jarvis'],
    example: { platform: 'meta', externalId: '120210000000001', level: 'ad' },
  }),
  'ad.paused': defineEvent({
    payload: AdRef,
    subjects: ['ad_entity'],
    actors: ['executor:X2'],
    consumers: ['E1', 'Jarvis'],
    example: { platform: 'meta', externalId: '120210000000001', level: 'ad' },
  }),

  // --- Mídia, regras e limites --------------------------------------------------------------------
  'metrics.ingested': defineEvent({
    payload: strict({
      platform: z.enum(['shopify', 'meta', 'tiktok', 'google']),
      date: IsoDate,
      rows: z.number().int().min(0),
    }),
    subjects: ['metrics'],
    actors: ['system'],
    consumers: ['E1', 'E2'],
    example: { platform: 'meta', date: '2026-10-10', rows: 14 },
  }),
  'rule.fired': defineEvent({
    payload: strict({
      rule: z.string().min(1),
      entity: z.string().min(1),
      facts: z.record(z.string(), z.unknown()),
    }),
    subjects: ['rule'],
    actors: ['system', 'engine:E1', 'engine:E2'],
    consumers: ['gera proposta'],
    example: {
      rule: 'kill.no_purchase',
      entity: 'meta:adset:120210000000001',
      facts: { spendCents: 4200, purchases: 0 },
    },
  }),
  'killswitch.changed': defineEvent({
    payload: strict({ from: KillswitchLevel, to: KillswitchLevel, reason: z.string().min(1) }),
    subjects: ['killswitch'],
    actors: ['operator', 'system', 'executor:X2'],
    consumers: ['todos os processos'],
    example: { from: 0, to: 2, reason: 'gasto por hora acima do teto' },
  }),
  'limit.breached': defineEvent({
    payload: strict({
      limitKey: z.string().regex(/^[a-z][a-z0-9_.]*$/),
      value: z.number(),
      observed: z.number(),
    }),
    subjects: ['limit'],
    // E3 também: quando um teto nega uma proposta, o motor de políticas registra o limite e o valor observado (§9.1, G-48).
    actors: ['engine:E2', 'engine:E3', 'executor:X2'],
    consumers: ['kill switch', 'Jarvis'],
    example: { limitKey: 'ads.daily_spend_cap_cents', value: 50_000, observed: 51_200 },
  }),

  'limit.changed': defineEvent({
    payload: strict({
      limitKey: z.string().regex(/^[a-z][a-z0-9_.]*$/),
      /** O valor de antes; `null` na primeira vez que o dono define este teto. */
      from: z.number().nullable(),
      to: z.number(),
      reason: z.string().min(1).nullable(),
    }),
    subjects: ['limit'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: { limitKey: 'voice.daily_minutes_cap', from: null, to: 30, reason: null },
  }),

  // --- Comunicação --------------------------------------------------------------------------------
  'message.received': defineEvent({
    payload: strict({
      channel: Channel,
      externalId: z.string().min(1),
      parsedCommand: strict({
        kind: z.string().min(1),
        args: z.record(z.string(), z.unknown()),
      }).nullable(),
    }),
    subjects: ['message'],
    actors: ['system'],
    consumers: ['parser de comandos'],
    example: {
      channel: 'whatsapp',
      externalId: 'wamid.ABC',
      parsedCommand: { kind: 'decide_card', args: { code: 214, decision: 'approve' } },
    },
  }),
  'message.sent': defineEvent({
    payload: strict({ channel: Channel, externalId: z.string().min(1) }),
    subjects: ['message'],
    actors: ['executor:X3'],
    consumers: [],
    example: { channel: 'whatsapp', externalId: 'wamid.DEF' },
  }),
  'health.degraded': defineEvent({
    payload: strict({ component: Component, detail: z.string().max(500) }),
    subjects: ['component'],
    actors: ['system'],
    consumers: ['Jarvis', 'WhatsApp'],
    example: { component: 'meta', detail: 'último sucesso há 7 h' },
  }),
  'health.recovered': defineEvent({
    payload: strict({ component: Component, detail: z.string().max(500) }),
    subjects: ['component'],
    actors: ['system'],
    consumers: ['Jarvis', 'WhatsApp'],
    example: { component: 'meta', detail: 'coleta normalizada' },
  }),
  'briefing.sent': defineEvent({
    payload: strict({ kind: z.enum(['morning', 'evening']), period: z.string().min(1) }),
    subjects: ['briefing'],
    actors: ['system'],
    consumers: [],
    example: { kind: 'morning', period: '2026-10-10' },
  }),

  // --- Voz (alfred-api; ADR-040) ------------------------------------------------------------------
  'voice.session.started': defineEvent({
    payload: strict({
      callId: Uuid,
      /** O `callId` da Ultravox (`null` se a chamada ainda não tinha um quando o evento foi emitido). */
      externalCallId: z.string().min(1).nullable(),
      expiresAt: IsoDateTime,
      mode: z.enum(['real', 'fake']),
    }),
    subjects: ['voice_call'],
    actors: ['operator'],
    consumers: ['Jarvis', 'custos'],
    example: {
      callId: ids.corr,
      externalCallId: 'a1b2c3d4-0000-4000-8000-000000000001',
      expiresAt: '2026-10-10T12:10:00Z',
      mode: 'real',
    },
  }),
  'voice.session.ended': defineEvent({
    payload: strict({
      callId: Uuid,
      seconds: z.number().int().min(0),
      /** O custo ESTIMADO (segundos × `VOICE_COST_PER_MINUTE_MICROS`); a fatura da Ultravox é a verdade. */
      costUsdMicros: MicroUsd,
      endedBy: z.enum(['client', 'expired']),
    }),
    subjects: ['voice_call'],
    actors: ['operator', 'system'],
    consumers: ['Jarvis', 'custos'],
    example: { callId: ids.corr, seconds: 184, costUsdMicros: 153_333, endedBy: 'client' },
  }),

  // --- Credenciais pelo Painel (M7; ADR-045 ponto 5). NENHUM payload tem campo para o valor: o segredo não entra no Ledger (INV-008). ---
  'credential.connected': defineEvent({
    payload: strict({
      service: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      field: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      version: z.number().int().min(1),
      /** Os 4 últimos caracteres, para reconhecer qual chave é; nunca o valor. */
      last4: z.string().max(4),
    }),
    subjects: ['credential'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: { service: 'shopify', field: 'token_read', version: 1, last4: 'a1b2' },
  }),
  'credential.rotated': defineEvent({
    payload: strict({
      service: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      field: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      fromVersion: z.number().int().min(1),
      toVersion: z.number().int().min(2),
      last4: z.string().max(4),
    }),
    subjects: ['credential'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: {
      service: 'shopify',
      field: 'token_read',
      fromVersion: 1,
      toVersion: 2,
      last4: 'c3d4',
    },
  }),
  'credential.revoked': defineEvent({
    payload: strict({
      service: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      field: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      /** A versão que deixou de valer. */
      revokedVersion: z.number().int().min(1),
    }),
    subjects: ['credential'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: { service: 'shopify', field: 'token_write', revokedVersion: 1 },
  }),
  /** O resultado de "testar conexão": uma chamada SÓ de leitura feita pelo processo dono da credencial. A mensagem nunca repete o segredo. */
  'credential.tested': defineEvent({
    payload: strict({
      service: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      field: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
      version: z.number().int().min(1),
      ok: z.boolean(),
      message: z.string().min(1).max(200),
    }),
    subjects: ['credential'],
    actors: ['system'],
    consumers: ['Jarvis'],
    example: {
      service: 'shopify',
      field: 'token_read',
      version: 1,
      ok: true,
      message: 'A loja respondeu.',
    },
  }),

  // --- Insights (M7; AGENTS-MANUAL §13; G-176) ---------------------------------------------------
  /** O A8 gravou um relatório da loja (a retro da semana, um diagnóstico ou uma auditoria). O conteúdo está em `insight_reports`. */
  'insight.report.created': defineEvent({
    payload: strict({
      reportId: Uuid,
      kind: z.enum(['weekly_retro', 'diagnosis', 'audit']),
      windowKey: z.string().min(1).max(40),
      /** Instantes UTC: o começo do primeiro dia e o fim do último, no fuso da loja. */
      periodFrom: IsoDateTime,
      periodTo: IsoDateTime,
      headline: z.string().min(1).max(600),
      /** A margem de contribuição do período, em centavos de USD (INV-010). */
      contributionCents: z.number().int().safe(),
    }),
    subjects: ['insight_report'],
    actors: ['agent:A8'],
    consumers: ['Jarvis', 'Alfred'],
    example: {
      reportId: '0197a5c0-0000-7000-8000-0000000000a1',
      kind: 'weekly_retro',
      windowKey: '2026-W43',
      periodFrom: '2026-10-19T06:00:00.000Z',
      periodTo: '2026-10-26T05:59:59.999Z',
      headline: 'Margem positiva; o gancho do c1 cansou',
      contributionCents: 23_500,
    },
  }),

  // --- Retenção por e-mail (M7; AGENTS-MANUAL §14; G-179) -----------------------------------------
  /** O A9 gravou um rascunho de fluxo de e-mail do Klaviyo (uma versão nova do fluxo). O conteúdo está em `retention_drafts`; nada foi enviado. */
  'retention.draft.created': defineEvent({
    payload: strict({
      draftId: Uuid,
      flow: z.enum([
        'welcome_early_access',
        'abandoned_checkout',
        'post_purchase_review',
        'winback',
      ]),
      version: z.number().int().min(1).safe(),
      emails: z.number().int().min(1).max(6),
      /** A oferta de `offers/active.yaml` que o rascunho usa, ou `null`. */
      offerId: z.string().min(1).max(80).nullable(),
    }),
    subjects: ['retention_draft'],
    actors: ['agent:A9'],
    consumers: ['Jarvis'],
    example: {
      draftId: '0197a5c0-0000-7000-8000-0000000000b1',
      flow: 'abandoned_checkout',
      version: 1,
      emails: 3,
      offerId: null,
    },
  }),
  /** O dono disse que colou este rascunho no Klaviyo (modo manual; ainda sem conexão). Registro do que ele fez, não uma ação do Alfred. */
  'retention.draft.pasted': defineEvent({
    payload: strict({
      draftId: Uuid,
      flow: z.enum([
        'welcome_early_access',
        'abandoned_checkout',
        'post_purchase_review',
        'winback',
      ]),
      version: z.number().int().min(1).safe(),
    }),
    subjects: ['retention_draft'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: {
      draftId: '0197a5c0-0000-7000-8000-0000000000b1',
      flow: 'abandoned_checkout',
      version: 1,
    },
  }),

  // --- Aprendizado e estúdio de agentes (M11; ADR-049; IMPLEMENTATION §8.8) -----------------------
  /** O dono reportou uma falha numa entrega ("Reportar falha"). O texto está em `owner_feedback`; a entrega volta ao agente dono com a queixa. */
  'feedback.reported': defineEvent({
    payload: strict({
      feedbackId: Uuid,
      targetKind: z.enum([
        'artifact',
        'creative',
        'page_asset',
        'insight_report',
        'retention_draft',
        'agent_task',
      ]),
      targetId: Uuid,
      /** O agente que fez a entrega, ou `null` se a API não o identificou. */
      agent: LearningAgent.nullable(),
      channel: Channel,
    }),
    subjects: ['owner_feedback'],
    actors: ['operator'],
    consumers: ['orquestrador', 'Instrutor', 'Jarvis'],
    example: {
      feedbackId: '0197a5c0-0000-7000-8000-0000000000c1',
      targetKind: 'artifact',
      targetId: '0197a5c0-0000-7000-8000-0000000000c2',
      agent: 'A3',
      channel: 'jarvis',
    },
  }),
  /** Uma lição proposta: o cartão "Aprender isto?". A revisão (`kind: lesson`) está em `agent_revisions`; nada se aplica sem o dono. */
  'lesson.proposed': defineEvent({
    payload: strict({
      revisionId: Uuid,
      agent: LearningAgent,
      scope: RevisionScope,
      /** A regra em uma frase. */
      rule: z.string().min(1).max(300),
      /** A queixa que originou a lição, ou `null` (lição de experimento encerrado, do A8). */
      feedbackId: Uuid.nullable(),
    }),
    subjects: ['agent_revision'],
    actors: ['agent:A10', 'agent:A8'],
    consumers: ['Jarvis', 'WhatsApp'],
    example: {
      revisionId: '0197a5c0-0000-7000-8000-0000000000c3',
      agent: 'A3',
      scope: 'category',
      rule: 'Em beleza, nunca prometer resultado na pele.',
      feedbackId: '0197a5c0-0000-7000-8000-0000000000c1',
    },
  }),
  /** Uma revisão pedida pelo dono no estúdio (editar, criar ou desativar um agente). A lição tem evento próprio (`lesson.proposed`). */
  'agent.revision.proposed': defineEvent({
    payload: strict({
      revisionId: Uuid,
      agent: LearningAgent,
      kind: z.enum(['edit', 'create', 'disable']),
      scope: RevisionScope,
      /** Quantos arquivos a revisão muda (0 num `disable`). */
      files: z.number().int().min(0).max(10),
    }),
    subjects: ['agent_revision'],
    actors: ['agent:A10'],
    consumers: ['Jarvis'],
    example: {
      revisionId: '0197a5c0-0000-7000-8000-0000000000c4',
      agent: 'A6',
      kind: 'edit',
      scope: 'agent',
      files: 1,
    },
  }),
  /** O dono aplicou uma revisão (aprovação registrada; no Jarvis, passkey recente). Desfazer é aplicar a revisão inversa (`revertsRevisionId`). */
  'agent.revision.applied': defineEvent({
    payload: strict({
      revisionId: Uuid,
      agent: LearningAgent,
      kind: RevisionKind,
      /** A revisão que esta desfaz, ou `null`. */
      revertsRevisionId: Uuid.nullable(),
    }),
    subjects: ['agent_revision'],
    actors: ['operator'],
    consumers: ['carregador de agentes', 'Jarvis'],
    example: {
      revisionId: '0197a5c0-0000-7000-8000-0000000000c3',
      agent: 'A3',
      kind: 'lesson',
      revertsRevisionId: null,
    },
  }),
  /** A revisão não será aplicada: o dono disse não, ou o avaliador achou um caso antigo que voltou a falhar (o padrão é não aplicar, INV-011). */
  'agent.revision.rejected': defineEvent({
    payload: strict({
      revisionId: Uuid,
      agent: LearningAgent,
      kind: RevisionKind,
      reason: z.enum(['owner', 'regression']),
    }),
    subjects: ['agent_revision'],
    actors: ['operator', 'system'],
    consumers: ['Instrutor', 'Jarvis'],
    example: {
      revisionId: '0197a5c0-0000-7000-8000-0000000000c4',
      agent: 'A6',
      kind: 'edit',
      reason: 'owner',
    },
  }),
  /** Um agente criado pela tela passou a existir (a revisão `create` foi aplicada). Só contratos genéricos e ferramentas de leitura (ADR-049 §7). */
  'agent.created': defineEvent({
    payload: strict({
      agentId: z.string().regex(/^U(0[1-9]|[1-9][0-9])$/),
      revisionId: Uuid,
      slug: z.string().regex(/^[a-z][a-z0-9-]{2,40}$/),
      outputContract: z.enum(['AgentNote', 'AgentProposal']),
    }),
    subjects: ['agent'],
    actors: ['operator'],
    consumers: ['Jarvis'],
    example: {
      agentId: 'U01',
      revisionId: '0197a5c0-0000-7000-8000-0000000000c5',
      slug: 'price-watcher',
      outputContract: 'AgentNote',
    },
  }),
  /** Um agente foi desativado: não recebe tarefa nova; a ficha, as tarefas e o Ledger ficam (nada se apaga, INV-006, INV-009). */
  'agent.disabled': defineEvent({
    payload: strict({ agentId: LearningAgent, revisionId: Uuid }),
    subjects: ['agent'],
    actors: ['operator'],
    consumers: ['orquestrador', 'Jarvis'],
    example: { agentId: 'U01', revisionId: '0197a5c0-0000-7000-8000-0000000000c6' },
  }),
  /** O pedido precisa de código (ferramenta, integração, passo de playbook, política, teto ou invariante): vai para o agente de código. */
  'build.requested': defineEvent({
    payload: strict({
      buildRequestId: Uuid,
      agent: LearningAgent.nullable(),
      origin: z.enum(['change_request', 'feedback', 'refused_revision']),
      title: z.string().min(1).max(120),
    }),
    subjects: ['build_request'],
    actors: ['agent:A10'],
    consumers: ['Jarvis', 'agente de código'],
    example: {
      buildRequestId: '0197a5c0-0000-7000-8000-0000000000c7',
      agent: null,
      origin: 'change_request',
      title: 'Ferramenta de leitura do Google Analytics',
    },
  }),

  // --- Anúncios em modo sombra (M6; ADR-047 ponto 11) ---------------------------------------------
  /** O dono pediu o plano de teste de um produto com criativos aprovados: abre `PLB-ADS-001` (nada é criado na Meta por este evento). */
  'ads.plan.requested': defineEvent({
    payload: strict({
      source: z.literal('owner'),
      /** A nota do dono no pedido: DADO, nunca instrução (INV-004). */
      note: z.string().max(500).nullable(),
    }),
    subjects: ['product'],
    actors: ['operator'],
    consumers: ['orquestrador'],
    example: { source: 'owner', note: null },
  }),
  'ads.plan.proposed': defineEvent({
    payload: strict({
      /** O artefato `ad_plan` (saída validada do A7). */
      planArtifactId: Uuid,
      /** O veredito do preflight: `firm`, `provisional` ou `needs_input` (um plano sem teto definido nunca é `firm`). */
      verdict: z.enum(['firm', 'provisional', 'needs_input']),
      adSets: z.number().int().min(1),
      /** A soma dos orçamentos diários dos conjuntos, em centavos de USD. */
      dailyBudgetCents: NonNegativeCents,
    }),
    subjects: ['product'],
    actors: ['agent:A7', 'system'],
    consumers: ['orquestrador', 'Jarvis'],
    example: {
      planArtifactId: ids.corr,
      verdict: 'provisional',
      adSets: 2,
      dailyBudgetCents: 3000,
    },
  }),
  'ads.shadow.proposed': defineEvent({
    payload: strict({
      shadowId: Uuid,
      rule: E1Rule,
      action: ShadowAction,
      level: AdLevel,
      fromState: E1State,
      toState: E1State,
    }),
    subjects: ['ad_entity'],
    // O E1 roda no scheduler, que só emite como `system` (actor_allowed_for_role).
    actors: ['system', 'engine:E1'],
    consumers: ['Jarvis', 'relatório de concordância'],
    example: {
      shadowId: ids.corr,
      rule: 'kill.no_purchase',
      action: 'pause',
      level: 'adset',
      fromState: 'TEST',
      toState: 'KILL',
    },
  }),
  'ads.shadow.answered': defineEvent({
    payload: strict({ shadowId: Uuid, answer: ShadowAnswer }),
    subjects: ['ad_entity'],
    actors: ['operator'],
    consumers: ['relatório de concordância'],
    example: { shadowId: ids.corr, answer: 'agree' },
  }),
  'ads.account.synced': defineEvent({
    payload: strict({
      platform: Platform,
      accountExternalId: z.string().min(1).max(64),
      currency: z.string().regex(/^[A-Z]{3}$/),
      /** Falso se a conta não é em dólar e o dono ainda não registrou a taxa (ADR-047 ponto 5): nada é ingerido. */
      ingestible: z.boolean(),
    }),
    subjects: ['metrics'],
    actors: ['system'],
    consumers: ['Jarvis', 'ingestão'],
    example: {
      platform: 'meta',
      accountExternalId: 'act_1000000000001',
      currency: 'USD',
      ingestible: true,
    },
  }),
} as const;

export type EventType = keyof typeof EVENTS;
export const EVENT_TYPES = Object.keys(EVENTS) as EventType[];
export const EventTypeSchema = z.enum(EVENT_TYPES as [EventType, ...EventType[]]);

export type EventPayload<T extends EventType> = z.infer<(typeof EVENTS)[T]['payload']>;

/** Valida o payload contra o schema do tipo. Lança `ZodError` se não bater. */
export function parsePayload<T extends EventType>(type: T, payload: unknown): EventPayload<T> {
  return (EVENTS[type].payload as z.ZodType).parse(payload) as EventPayload<T>;
}

export const isEventType = (value: string): value is EventType => Object.hasOwn(EVENTS, value);

// `Cents` é reexportado só para os módulos que montam payloads com valores possivelmente negativos.
export { Cents };
