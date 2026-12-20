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
  AGENT_IDS,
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
import { ACCESS_GATE_DENIAL_REASONS, EmailHash, MaskedEmail } from '../access';
import { BackupRef, ReleaseVersion, RunningVersion, SYSTEM_UPDATE_PHASES } from '../system';

export { SUBJECT_TYPES, SubjectType, RUN_CONTROL_REFUSALS, type RunControlRefusal } from './types';
import { RUN_CONTROL_REFUSALS, type EventTypeName, type SubjectType } from './types';

export interface EventDef<S extends z.ZodType = z.ZodType> {
  /** Schema do payload (estrito). */
  payload: S;
  /** Tipos de assunto (`subject.type`) com que este evento pode ser emitido. */
  subjects: readonly SubjectType[];
  /** Atores representativos que o emitem; ao menos um precisa ser permitido a algum papel do banco. */
  actors: readonly string[];
  /** Quem consome (informativo; o roteamento real está em `subscriptions.ts` da Alfred). */
  consumers: readonly string[];
}

const defineEvent = <S extends z.ZodType>(def: EventDef<S>): EventDef<S> => def;
const strict = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);

const Executor = z.enum(['X1', 'X2', 'X3', 'X4', 'X5', 'X6']);
const CredentialName = z.string().regex(/^[a-z][a-z0-9_]{1,30}$/);
/**
 * As duas formas de um evento de credencial: a do COFRE (`vault`: os campos de versão obrigatórios, sem `requestId`) e a da SESSÃO da Dreamina
 * (`service: 'dreamina'`, `field: 'session'`, com `requestId` e sem os campos do cofre; ADR-050). Um campo do outro lado é erro.
 */
function credentialShape(
  p: Record<string, unknown>,
  ctx: z.RefinementCtx,
  vault: readonly string[],
  sessionOnly: readonly string[] = [],
): void {
  const session = p.service === 'dreamina';
  if (session && p.field !== 'session') {
    ctx.addIssue({
      code: 'custom',
      path: ['field'],
      message: "a sessão da Dreamina usa field 'session'",
    });
  }
  const required = session ? ['requestId', ...sessionOnly] : vault;
  const absent = session ? vault : ['requestId', ...sessionOnly];
  for (const key of required) {
    if (p[key] === undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'obrigatório' });
  }
  for (const key of absent) {
    if (p[key] !== undefined)
      ctx.addIssue({ code: 'custom', path: [key], message: 'não vale nesta credencial' });
  }
}

/** Todo agente pode assinar os eventos do runtime (`agent.task.*`, `artifact.created`); o banco confere o papel que emite. */
const AGENT_ACTORS = AGENT_IDS.map((id) => `agent:${id}`);
/**
 * Os agentes criados pela tela Agentes (`agent:U01`…`agent:U99`; M11, T-1109): rodam tarefas e pedem a decisão do dono (`proposal.created`),
 * nada mais. O banco confere o papel que emite (`actor_allowed_for_role`, migração 0031).
 */
const CUSTOM_AGENT_ACTORS = Array.from(
  { length: 99 },
  (_, i) => `agent:U${String(i + 1).padStart(2, '0')}`,
);
const TASK_ACTORS = [...AGENT_ACTORS, ...CUSTOM_AGENT_ACTORS];
/**
 * Um agente nos eventos do aprendizado (M11): os do pacote (`A0` a `A9`), o Instrutor (`A10`), o Research (`A11`, M14) e os criados pela tela (`U01` a `U99`). Mesma
 * forma de `RevisableAgentId` (`agents/agent-revision.ts`), repetida aqui para o índice principal não carregar os contratos de agente (INV-023).
 */
const LearningAgent = z.string().regex(/^(A([0-9]|1[01])|U(0[1-9]|[1-9][0-9]))$/);
const RevisionKind = z.enum(['lesson', 'edit', 'create', 'disable', 'enable']);
/** Quem roda uma tarefa: um agente do pacote (`A0`–`A11`) ou um criado pela tela (`U01`–`U99`, T-1109). */
const TaskAgent = z.union([AgentId, z.string().regex(/^U(0[1-9]|[1-9][0-9])$/)]);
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
  }),
  'shopify.refund.created': defineEvent({
    payload: strict({ orderGid: ShopifyGid('Order'), amountCents: NonNegativeCents }),
    subjects: ['order'],
    actors: ['shopify'],
    consumers: ['E2', 'A8'],
  }),
  'shopify.inventory.updated': defineEvent({
    payload: strict({ inventoryItemGid: ShopifyGid('InventoryItem'), available: z.number().int() }),
    subjects: ['inventory_item'],
    actors: ['shopify'],
    consumers: ['E2'],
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
  }),
  'product.stage.changed': defineEvent({
    payload: strict({ from: ProductStage.nullable(), to: ProductStage, reason: z.string().min(1) }),
    subjects: ['product'],
    actors: ['system'],
    consumers: ['Jarvis', 'SLA'],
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
  }),
  // O Research (A11; M14; ADR-057 §8; G-197): UMA vez por lote, antes do A1. O evento diz se ele rodou e as contagens; nenhum texto de fora
  // viaja aqui (INV-004). `ran = false` é a falha segura (INV-011): o lote seguiu como antes, e `reason` diz por quê, em português.
  'discovery.research.completed': defineEvent({
    payload: strict({
      ran: z.boolean(),
      /** Quantos candidatos do lote foram entregues ao Research. */
      pool: z.number().int().min(0),
      /** Quantos tiveram dossiê e conta do código. */
      scored: z.number().int().min(0),
      proceed: z.number().int().min(0),
      investigate: z.number().int().min(0),
      /** Quantos pararam (eliminatório, nota baixa ou corte da triagem): não gastam chamada do A1. */
      stopped: z.number().int().min(0),
      /** Em quantos a conta do modelo divergiu da do código (o código vence). */
      diverged: z.number().int().min(0),
      /** Por que não rodou; `null` quando rodou. */
      reason: z.string().min(1).max(300).nullable(),
    }),
    subjects: ['discovery_batch'],
    actors: ['agent:A11'],
    consumers: ['Jarvis'],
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
  }),
  'page.asset.generated': defineEvent({
    payload: strict({ assetId: Uuid, costUsdMicros: MicroUsd, bytes: z.number().int().min(1) }),
    subjects: ['page_asset'],
    actors: ['executor:X5'],
    consumers: ['Jarvis', 'motor dos ativos'],
  }),
  'page.asset.failed': defineEvent({
    payload: strict({ code: z.string().min(1).max(40), message: z.string().min(1).max(500) }),
    subjects: ['page_asset'],
    actors: ['executor:X5', 'system'],
    consumers: ['Jarvis'],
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
  }),

  // --- Agentes ------------------------------------------------------------------------------------
  'agent.task.started': defineEvent({
    payload: strict({ taskId: Uuid, agent: TaskAgent, model: ModelAlias }),
    subjects: ['agent_task'],
    actors: TASK_ACTORS,
    consumers: ['Jarvis'],
  }),
  'agent.task.finished': defineEvent({
    payload: strict({
      taskId: Uuid,
      agent: TaskAgent,
      model: ModelAlias,
      status: z.enum(['succeeded', 'invalid_output', 'budget_exceeded', 'error']),
      costUsdMicros: MicroUsd,
    }),
    subjects: ['agent_task'],
    actors: TASK_ACTORS,
    consumers: ['Jarvis', 'orquestrador', 'custos'],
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
  }),

  // --- Propostas, política e aprovações -----------------------------------------------------------
  'proposal.created': defineEvent({
    payload: strict({ proposalId: Uuid, actionType: ProposalAction, risk: Risk }),
    subjects: ['proposal'],
    // `system`: o orquestrador (sem LLM) propõe o passo `proposal` de um playbook (ADR-033).
    actors: [...TASK_ACTORS, 'engine:E1', 'engine:E2', 'operator', 'system'],
    consumers: ['motor de políticas'],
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
  }),
  'approval.expired': defineEvent({
    payload: strict({ proposalId: Uuid, shortCode: z.number().int().positive() }),
    subjects: ['approval'],
    actors: ['system'],
    consumers: ['orquestrador'],
  }),

  // --- Execução (executores) ----------------------------------------------------------------------
  'action.started': defineEvent({
    payload: strict({ actionId: Uuid, proposalId: Uuid, executor: Executor }),
    subjects: ['action'],
    actors: ['executor:X1', 'executor:X2', 'executor:X5', 'executor:X3', 'executor:X6'],
    consumers: ['Jarvis'],
  }),
  'action.succeeded': defineEvent({
    payload: strict({ actionId: Uuid, externalRef: z.string().nullable() }),
    subjects: ['action'],
    actors: ['executor:X1', 'executor:X2', 'executor:X5', 'executor:X3', 'executor:X6'],
    consumers: ['orquestrador', 'Jarvis'],
  }),
  'action.failed': defineEvent({
    payload: strict({ actionId: Uuid, error: z.string().min(1).max(1000) }),
    subjects: ['action'],
    actors: ['executor:X1', 'executor:X2', 'executor:X5', 'executor:X3', 'executor:X6'],
    consumers: ['orquestrador', 'Jarvis'],
  }),
  'action.rolled_back': defineEvent({
    payload: strict({ actionId: Uuid, snapshotId: z.string().min(1) }),
    subjects: ['action'],
    actors: ['executor:X1'],
    consumers: ['Jarvis'],
  }),
  'page.published': defineEvent({
    payload: strict({ productId: Uuid, artifactId: Uuid, snapshotId: z.string().min(1) }),
    subjects: ['product'],
    actors: ['executor:X1'],
    consumers: ['orquestrador'],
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
  }),
  'creative.ready': defineEvent({
    // G-102: o custo de IA é em micro-dólares (INV-010), como em `agent.task.finished`.
    payload: strict({ creativeId: Uuid, costUsdMicros: MicroUsd }),
    subjects: ['creative'],
    actors: ['executor:X5'],
    consumers: ['A5', 'motor de criativos'],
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
  }),
  'ad.created_paused': defineEvent({
    payload: AdRef,
    subjects: ['ad_entity'],
    actors: ['executor:X2'],
    consumers: ['E1', 'Jarvis'],
  }),
  'ad.activated': defineEvent({
    payload: AdRef,
    subjects: ['ad_entity'],
    actors: ['executor:X2'],
    consumers: ['E1', 'Jarvis'],
  }),
  'ad.paused': defineEvent({
    payload: AdRef,
    subjects: ['ad_entity'],
    actors: ['executor:X2'],
    consumers: ['E1', 'Jarvis'],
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
  }),
  'killswitch.changed': defineEvent({
    payload: strict({ from: KillswitchLevel, to: KillswitchLevel, reason: z.string().min(1) }),
    subjects: ['killswitch'],
    actors: ['operator', 'system', 'executor:X2'],
    consumers: ['todos os processos'],
  }),
  'limit.breached': defineEvent({
    payload: strict({
      limitKey: z.string().regex(/^[a-z][a-z0-9_.]*$/),
      value: z.number(),
      observed: z.number(),
    }),
    subjects: ['limit'],
    // E3 também: quando um teto nega uma proposta, o motor de políticas registra o limite e o valor observado (§9.1, G-48).
    // Os agentes: o runtime assina como o agente cuja tarefa o teto de IA do dia barrou (G-208; o banco só deixa esse processo assinar assim).
    actors: ['engine:E2', 'engine:E3', 'executor:X2', ...TASK_ACTORS],
    consumers: ['kill switch', 'Jarvis'],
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
  }),
  'message.sent': defineEvent({
    payload: strict({ channel: Channel, externalId: z.string().min(1) }),
    subjects: ['message'],
    actors: ['executor:X3'],
    consumers: [],
  }),
  'health.degraded': defineEvent({
    payload: strict({ component: Component, detail: z.string().max(500) }),
    subjects: ['component'],
    actors: ['system'],
    consumers: ['Jarvis', 'WhatsApp'],
  }),
  'health.recovered': defineEvent({
    payload: strict({ component: Component, detail: z.string().max(500) }),
    subjects: ['component'],
    actors: ['system'],
    consumers: ['Jarvis', 'WhatsApp'],
  }),
  /**
   * O executor registrou o webhook da Evolution na instância do dono (M11; ADR-053 ponto 5): só quando ela não tinha webhook ou já apontava para
   * a Alfred (nunca troca um webhook de outro destino). O segredo do cabeçalho nunca entra aqui (INV-008).
   */
  'channel.webhook_registered': defineEvent({
    payload: strict({
      instance: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
      url: z.url().max(300),
    }),
    subjects: ['component'],
    actors: ['executor:X3'],
    consumers: ['Jarvis'],
  }),
  'briefing.sent': defineEvent({
    payload: strict({ kind: z.enum(['morning', 'evening']), period: z.string().min(1) }),
    subjects: ['briefing'],
    actors: ['system'],
    consumers: [],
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
  }),
  /** A chamada nasceu pela palavra de ativação detectada no computador do dono (M12; ADR-054 ponto 3). Nunca áudio: o modelo e a pontuação. */
  'voice.wake': defineEvent({
    payload: strict({
      callId: Uuid,
      model: z.string().min(1).max(60),
      score: z.number().min(0).max(1),
    }),
    subjects: ['voice_call'],
    actors: ['operator'],
    consumers: ['Jarvis'],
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
  }),
  // Anexo do dono na conversa (ADR-067). NUNCA o conteúdo nem o nome do arquivo: só o que o identifica (INV-004, INV-009).
  'owner.attachment.received': defineEvent({
    payload: strict({
      attachmentId: Uuid,
      kind: z.enum(['image', 'video']),
      mime: z.enum([
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/gif',
        'video/mp4',
        'video/quicktime',
        'video/webm',
      ]),
      bytes: z.number().int().min(1),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      callId: Uuid.nullable(),
    }),
    subjects: ['attachment'],
    actors: ['operator'],
    consumers: ['Jarvis'],
  }),

  // --- Credenciais pelo Painel (M7; ADR-045 ponto 5). NENHUM payload tem campo para o valor: o segredo não entra no Ledger (INV-008). ---
  // A Dreamina (M11; ADR-050 ponto 3) não tem chave: a credencial é a SESSÃO da CLI no executor. Os mesmos eventos, com assunto
  // `credential:dreamina`, `field: 'session'` e o pedido do dono (`requestId`) no lugar da versão do cofre: nunca o código de dispositivo,
  // o token nem dado da conta.
  'credential.connected': defineEvent({
    payload: strict({
      service: CredentialName,
      field: CredentialName,
      /** Cofre: a versão gravada. Ausente na sessão da Dreamina. */
      version: z.number().int().min(1).optional(),
      /** Cofre: os 4 últimos caracteres, para reconhecer qual chave é; nunca o valor. Ausente na sessão da Dreamina. */
      last4: z.string().max(4).optional(),
      /** Só na sessão da Dreamina: o pedido do dono que conectou. */
      requestId: Uuid.optional(),
    }).superRefine((p, ctx) => credentialShape(p, ctx, ['version', 'last4'])),
    subjects: ['credential'],
    actors: ['operator', 'executor:X5'],
    consumers: ['Jarvis'],
  }),
  'credential.rotated': defineEvent({
    payload: strict({
      service: CredentialName,
      field: CredentialName,
      fromVersion: z.number().int().min(1),
      toVersion: z.number().int().min(2),
      last4: z.string().max(4),
    }),
    subjects: ['credential'],
    actors: ['operator'],
    consumers: ['Jarvis'],
  }),
  'credential.revoked': defineEvent({
    payload: strict({
      service: CredentialName,
      field: CredentialName,
      /** Cofre: a versão que deixou de valer. Ausente na sessão da Dreamina. */
      revokedVersion: z.number().int().min(1).optional(),
      /** Só na sessão da Dreamina: o pedido do dono e o motivo (`logout`: desconectou; `switch`: saiu para trocar de conta). */
      requestId: Uuid.optional(),
      reason: z.enum(['logout', 'switch']).optional(),
    }).superRefine((p, ctx) => credentialShape(p, ctx, ['revokedVersion'], ['reason'])),
    subjects: ['credential'],
    actors: ['operator', 'executor:X5'],
    consumers: ['Jarvis'],
  }),
  /** O resultado de "testar conexão": uma chamada SÓ de leitura feita pelo processo dono da credencial. A mensagem nunca repete o segredo. */
  'credential.tested': defineEvent({
    payload: strict({
      service: CredentialName,
      field: CredentialName,
      /** Cofre: a versão testada. Ausente na sessão da Dreamina. */
      version: z.number().int().min(1).optional(),
      /** Só na sessão da Dreamina: o pedido do dono. */
      requestId: Uuid.optional(),
      ok: z.boolean(),
      message: z.string().min(1).max(200),
    }).superRefine((p, ctx) => credentialShape(p, ctx, ['version'])),
    subjects: ['credential'],
    // M11 (T-1116): o processo dos agentes testa o token da Apify como o A2, o único que a usa (o banco só deixa `agents_rw` assinar `agent:*`).
    actors: ['system', 'executor:X1', 'executor:X5', 'agent:A2'],
    consumers: ['Jarvis'],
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
        'campaign',
      ]),
      version: z.number().int().min(1).safe(),
      emails: z.number().int().min(1).max(6),
      /** A oferta de `offers/active.yaml` que o rascunho usa, ou `null`. */
      offerId: z.string().min(1).max(80).nullable(),
    }),
    subjects: ['retention_draft'],
    actors: ['agent:A9'],
    consumers: ['Jarvis'],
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
        'campaign',
      ]),
      version: z.number().int().min(1).safe(),
    }),
    subjects: ['retention_draft'],
    actors: ['operator'],
    consumers: ['Jarvis'],
  }),

  /**
   * O executor X3 criou o rascunho de um e-mail do A9 no Klaviyo, depois da aprovação do dono (T-730; ADR-071): os templates e, se campanha, a
   * campanha em RASCUNHO. Nada foi agendado nem enviado. `mode` diz se foi o Klaviyo de verdade ou o falso (sem rede).
   */
  'retention.klaviyo.drafted': defineEvent({
    payload: strict({
      draftId: Uuid,
      proposalId: Uuid,
      mode: z.enum(['real', 'fake']),
      templateIds: z.array(z.string().min(1).max(64)).min(1).max(6),
      campaignId: z.string().min(1).max(64).nullable(),
      rollbackRef: z.string().max(400),
    }),
    subjects: ['retention_draft'],
    actors: ['executor:X3'],
    consumers: ['Jarvis'],
  }),

  // --- Sinais da loja na Retenção (M12; ADR-055 §6; T-1211) ---------------------------------------
  /** Um sinal da loja chegou (webhook da Shopify, ou a fonte falsa do Klaviyo/helpdesk). Sem PII: `subjectRef` é opaco (e-mail hasheado); o payload é mínimo. */
  'store.signal.received': defineEvent({
    // `kind` e `source` são conjuntos fechados (StoreSignalKind/StoreSignalSource), impostos na origem — `recordStoreSignal` (entrada tipada) e o
    // CHECK de `store_signals` —, mas aqui no catálogo ficam como `string` de propósito: o catálogo entra no bundle da home via `parsePayload`
    // (o feed), e repetir as listas aqui estouraria o orçamento de JS da home (INV-023). O valor é sempre válido (RECONCILIATION G-192).
    payload: strict({
      signalId: Uuid,
      kind: z.string().max(40),
      source: z.string().max(20),
      /** E-mail hasheado ou referência opaca do cliente/pedido; nunca PII crua (INV-004). */
      subjectRef: z.string().max(200),
    }),
    subjects: ['store_signal'],
    actors: ['shopify', 'system'],
    consumers: ['Retenção', 'Jarvis'],
  }),
  /**
   * O A9 escreveu um rascunho de resposta a uma dúvida pré-venda. NADA é enviado (INV-001): o dono aprova antes. No M12 o rascunho é FALSO e vem
   * do agendador (`system`); a versão com modelo (A9) fica para quando a Retenção ligar de verdade.
   */
  'retention.reply.drafted': defineEvent({
    // `market` é fechado no contrato `RetentionReply` e no CHECK de `retention_reply_drafts`; `string` aqui para não repetir a lista no bundle da home.
    payload: strict({
      replyId: Uuid,
      signalId: Uuid,
      market: z.string().max(2),
    }),
    subjects: ['retention_reply'],
    actors: ['agent:A9', 'system'],
    consumers: ['Jarvis'],
  }),
  /** A resposta foi "enviada" pelo executor em modo FALSO (CONNECTORS_MODE=fake), depois da aprovação do dono. Nunca a de verdade (ADR-055 §6). */
  'retention.reply.sent': defineEvent({
    payload: strict({
      replyId: Uuid,
      signalId: Uuid,
      /** O destino falso onde a resposta "saiu" (helpdesk/Klaviyo falso), para o rollback_ref. */
      rollbackRef: z.string().max(200),
    }),
    subjects: ['retention_reply'],
    actors: ['executor:X3'],
    consumers: ['Jarvis'],
  }),

  // --- Comentário vira DM (M15; ADR-073) ----------------------------------------------------------
  // Sem texto do comentário nem nome de quem comentou (INV-004; §16.2): só ids, o hash e o resultado. Plataforma e motivo ficam `string` curta
  // aqui (o conjunto fechado é imposto na origem: `@homefy/contracts/social` e os CHECK da migração 0048), pelo orçamento de JS da home (G-192).
  /** O X6 gravou a ligação post → produto, depois da aprovação do dono (POL-SOCIAL-001). Nada foi à Meta. */
  'social.post.linked': defineEvent({
    payload: strict({
      linkId: Uuid,
      proposalId: Uuid,
      platform: z.string().max(20),
      postId: z.string().max(81),
      productId: Uuid,
    }),
    subjects: ['social_post'],
    actors: ['executor:X6'],
    consumers: ['Jarvis'],
  }),
  /** A ligação foi desligada (`social.unlink_post`): as DMs seguintes deste post param. */
  'social.post.unlinked': defineEvent({
    payload: strict({
      linkId: Uuid,
      proposalId: Uuid,
      platform: z.string().max(20),
      postId: z.string().max(81),
    }),
    subjects: ['social_post'],
    actors: ['executor:X6'],
    consumers: ['Jarvis'],
  }),
  /** Um comentário chegou pelo webhook da Meta, com assinatura conferida. `matched`: bateu com a palavra (comparação por código, sem modelo). */
  'social.comment.received': defineEvent({
    payload: strict({
      platform: z.string().max(20),
      postId: z.string().max(81),
      commentId: z.string().max(81),
      matched: z.boolean(),
    }),
    subjects: ['social_comment'],
    actors: ['meta'],
    consumers: ['X6', 'Jarvis'],
  }),
  /** O X6 enviou a DM com o link (uma por comentário, para sempre). Uma DM não se apaga: `rollbackRef` diz isso (ADR-073 ponto 4; G-77). */
  'social.dm.sent': defineEvent({
    payload: strict({
      messageId: Uuid,
      commentId: z.string().max(81),
      linkId: Uuid,
      mode: z.enum(['real', 'fake']),
      rollbackRef: z.string().max(200),
    }),
    subjects: ['social_comment'],
    actors: ['executor:X6'],
    consumers: ['Jarvis'],
  }),
  /** A DM não saiu, e por quê (o padrão seguro é parar, INV-011). */
  'social.dm.skipped': defineEvent({
    payload: strict({
      messageId: Uuid,
      commentId: z.string().max(81),
      linkId: Uuid.nullable(),
      reason: z.string().max(40),
    }),
    subjects: ['social_comment'],
    actors: ['executor:X6'],
    consumers: ['Jarvis', 'briefing'],
  }),
  /** A resposta pública curta ("Sent!") foi publicada no comentário. Esta se apaga: `rollbackRef` aponta a resposta. */
  'social.reply.posted': defineEvent({
    payload: strict({
      messageId: Uuid,
      commentId: z.string().max(81),
      replyId: z.string().max(81),
      mode: z.enum(['real', 'fake']),
      rollbackRef: z.string().max(200),
    }),
    subjects: ['social_comment'],
    actors: ['executor:X6'],
    consumers: ['Jarvis'],
  }),

  // --- "Aprovar ou Ajustar" (M12; ADR-055 §3) -----------------------------------------------------
  /** O dono clicou "Ajustar" numa entrega (o mesmo caminho de "Reportar falha"): mais um round até "certo de primeira". `delivery_adjustments` guarda a linha. */
  'delivery.adjusted': defineEvent({
    payload: strict({
      feedbackId: Uuid,
      /** A linha da entrega (o mesmo `Delivery.line`). */
      line: z.string().min(1).max(200),
      agent: LearningAgent.nullable(),
      department: z.enum([
        'research',
        'generate_1',
        'page_builder',
        'generate_2',
        'ads_test',
        'ads_scale',
        'retention',
      ]),
      /** Qual "Ajustar" desta linha (1 = o primeiro). */
      round: z.number().int().min(1),
    }),
    subjects: ['owner_feedback'],
    actors: ['operator'],
    consumers: ['Jarvis', 'orquestrador'],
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
  }),
  /** Um agente foi desativado: não recebe tarefa nova; a ficha, as tarefas e o Ledger ficam (nada se apaga, INV-006, INV-009). */
  'agent.disabled': defineEvent({
    payload: strict({ agentId: LearningAgent, revisionId: Uuid }),
    subjects: ['agent'],
    actors: ['operator'],
    consumers: ['orquestrador', 'Jarvis'],
  }),
  /** Um agente desativado voltou: a revisão `enable` desfez a `disable` (passkey recente). Recebe tarefa nova de novo. */
  'agent.enabled': defineEvent({
    payload: strict({ agentId: LearningAgent, revisionId: Uuid }),
    subjects: ['agent'],
    actors: ['operator'],
    consumers: ['orquestrador', 'Jarvis'],
  }),
  /**
   * O dono pediu algo na tela Agentes (T-1108, T-1109): mudar um agente, criar um ou rodar um agente criado. O texto do pedido fica na tarefa do
   * Instrutor ou do agente (`agent_tasks.input`), não aqui; a resposta volta como cartão, pedido de construção ou entrega.
   */
  'agent.requested': defineEvent({
    payload: strict({
      requestId: Uuid,
      /** O agente do pedido; `null` em "Criar agente" (o número sai quando o Instrutor escreve a revisão). */
      agent: LearningAgent.nullable(),
      kind: z.enum(['change', 'create', 'run']),
      channel: Channel,
    }),
    subjects: ['agent'],
    actors: ['operator'],
    consumers: ['Instrutor', 'agentes', 'Jarvis'],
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
  }),

  // --- Operação pela interface (M11; ADR-051; IMPLEMENTATION.md §17.6) -------------------------------------------------------------
  /**
   * O dono pediu "atualizar para a versão X" na tela Ajustes, com passkey recente. É a ORDEM que o `alfred-updater` aceita: ele confere que
   * este evento existe (só a API grava `operator`) antes de mexer em qualquer coisa.
   */
  'system.update_requested': defineEvent({
    payload: strict({
      updateId: Uuid,
      fromVersion: RunningVersion,
      targetVersion: ReleaseVersion,
    }),
    subjects: ['system_update'],
    actors: ['operator'],
    consumers: ['alfred-updater', 'Jarvis'],
  }),
  /** A versão nova está no ar e passou na checagem de saúde. A cópia do banco feita antes fica na VPS. */
  'system.updated': defineEvent({
    payload: strict({
      updateId: Uuid,
      fromVersion: RunningVersion,
      toVersion: ReleaseVersion,
      backupRef: BackupRef,
      seconds: z.number().int().min(0),
    }),
    subjects: ['system_update'],
    actors: ['system'],
    consumers: ['Jarvis'],
  }),
  /**
   * A atualização não ficou no ar: falhou numa etapa (ou o pedido venceu na fila, `failedPhase: 'expired'`) e o sistema seguiu ou voltou na
   * versão anterior. `restored: false` só quando a volta também falhou: aí o dono usa `infra/update.sh` (o runbook diz como).
   */
  'system.update_rolled_back': defineEvent({
    payload: strict({
      updateId: Uuid,
      fromVersion: RunningVersion,
      targetVersion: ReleaseVersion,
      failedPhase: z.enum([...SYSTEM_UPDATE_PHASES.filter((p) => p !== 'rollback'), 'expired']),
      restored: z.boolean(),
      backupRef: BackupRef.nullable(),
      /** Uma frase curta escrita pelo Alfred (nunca saída do Docker, INV-004). */
      reason: z.string().min(1).max(200),
    }),
    subjects: ['system_update'],
    actors: ['system'],
    consumers: ['Jarvis'],
  }),
  /**
   * Um convite de acesso (link de uso único) ou um código de bootstrap foi emitido: pelo terminal da VPS (`alfred invite`, `alfred bootstrap`,
   * `install.sh`; ator `system`) ou pelo dono, numa sessão com passkey recente (`operator`). O segredo nunca entra aqui (INV-008).
   */
  'auth.invite_issued': defineEvent({
    payload: strict({
      inviteId: Uuid,
      kind: z.enum(['invite', 'bootstrap_code']),
      via: z.enum(['cli', 'session']),
      expiresAt: IsoDateTime,
    }),
    subjects: ['access_invite'],
    actors: ['system', 'operator'],
    consumers: ['Jarvis'],
  }),
  /** Uma passkey nova entrou: pelo convite, pelo código de bootstrap ou por "Adicionar este aparelho" numa sessão com passkey recente. */
  'auth.passkey_registered': defineEvent({
    payload: strict({
      passkeyId: Uuid,
      via: z.enum(['invite', 'bootstrap_code', 'session']),
      /** O convite ou código usado; `null` quando veio de uma sessão. */
      inviteId: Uuid.nullable(),
      deviceType: z.enum(['singleDevice', 'multiDevice']),
    }),
    subjects: ['passkey'],
    actors: ['operator'],
    consumers: ['Jarvis'],
  }),

  // --- O portão Google do domínio do Jarvis (M13; ADR-056 ponto 8) ---------------------------------
  /**
   * Alguém passou pelo login Google do domínio e o e-mail estava na lista permitida: o cookie do portão foi emitido. Nunca o e-mail em claro nem
   * qualquer token (INV-008): só o endereço MASCARADO (`v***@gmail.com`) e um hash curto para correlacionar. Só o callback grava (a cada
   * requisição o Ledger não cresce).
   */
  'access.gate.allowed': defineEvent({
    payload: strict({
      emailMasked: MaskedEmail,
      emailHash: EmailHash,
      /** Por quanto tempo vale o cookie emitido. */
      sessionMinutes: z.number().int().min(1).max(10_080),
    }),
    subjects: ['access_gate'],
    actors: ['operator'],
    consumers: ['Jarvis'],
  }),
  /**
   * O portão recusou uma tentativa de login no callback. O motivo é um código fechado; o e-mail, quando o Google chegou a informar um, vai
   * mascarado. Nunca o que o Google respondeu (INV-004) e nunca token (INV-008).
   */
  'access.gate.denied': defineEvent({
    payload: strict({
      reason: z.enum(ACCESS_GATE_DENIAL_REASONS),
      emailMasked: MaskedEmail.nullable(),
      emailHash: EmailHash.nullable(),
    }),
    subjects: ['access_gate'],
    actors: ['system'],
    consumers: ['Jarvis'],
  }),
  /** O dono mudou a lista de e-mails que podem passar pelo portão (passkey recente). Só endereços mascarados. */
  'access.allowlist_changed': defineEvent({
    payload: strict({
      count: z.number().int().min(0).max(5),
      added: z.number().int().min(0).max(5),
      removed: z.number().int().min(0).max(5),
      emailsMasked: z.array(MaskedEmail).max(5),
    }),
    subjects: ['access_gate'],
    actors: ['operator'],
    consumers: ['Jarvis'],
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
  }),
  'ads.shadow.answered': defineEvent({
    payload: strict({ shadowId: Uuid, answer: ShadowAnswer }),
    subjects: ['ad_entity'],
    actors: ['operator'],
    consumers: ['relatório de concordância'],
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
  }),
} as const;

export type EventType = keyof typeof EVENTS;
export const EVENT_TYPES = Object.keys(EVENTS) as EventType[];
export const EventTypeSchema = z.enum(EVENT_TYPES as [EventType, ...EventType[]]);

/**
 * A lista leve (`events/types.ts`, sem esquema) e o catálogo dizem os MESMOS tipos: conferido aqui, em tempo de compilação, e no teste de ida e
 * volta (`test/catalog.test.ts`). O navegador lê a lista; o esquema de cada payload só vai aonde é lido (G-175, INV-023).
 */
type SameTypes = [EventType] extends [EventTypeName]
  ? [EventTypeName] extends [EventType]
    ? true
    : 'falta no catálogo'
  : 'falta em events/types.ts';
export const EVENT_TYPE_LISTS_MATCH: SameTypes = true;

export type EventPayload<T extends EventType> = z.infer<(typeof EVENTS)[T]['payload']>;

/** Valida o payload contra o schema do tipo. Lança `ZodError` se não bater. */
export function parsePayload<T extends EventType>(type: T, payload: unknown): EventPayload<T> {
  return (EVENTS[type].payload as z.ZodType).parse(payload) as EventPayload<T>;
}

export const isEventType = (value: string): value is EventType => Object.hasOwn(EVENTS, value);

// `Cents` é reexportado só para os módulos que montam payloads com valores possivelmente negativos.
export { Cents };
