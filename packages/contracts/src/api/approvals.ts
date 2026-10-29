/**
 * DTOs das decisões do dono (`GET /api/approvals`, `POST /api/approvals/:code/decision`, `GET /api/proposals/:id`),
 * IMPLEMENTATION.md §9.4, §11.2 e §13.3. O cartão do Jarvis mostra o que está sendo decidido, por quê, o resultado da
 * política com as condições que falharam, os fatos usados, o valor em risco e o prazo. Quem monta o cartão é a API; o Jarvis
 * só mostra e envia a resposta (ele não decide nada, §12).
 *
 * `status` é o da PROPOSTA (`proposals.status`): é ele que diz se o cartão ainda está aberto (`awaiting_approval`), foi
 * aprovado e espera o executor (`approved`), foi anulado pela política (`denied`) ou venceu (`expired`).
 */
import { z } from 'zod';
import { ProductionMode, VideoProviderId } from '../creatives';
import {
  Channel,
  IsoDateTime,
  MicroUsd,
  NonNegativeCents,
  ProductStage,
  Risk,
  Uuid,
} from '../primitives';

export const PROPOSAL_STATUSES = [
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
] as const;
export const ProposalStatus = z.enum(PROPOSAL_STATUSES);
export type ProposalStatus = z.infer<typeof ProposalStatus>;

/** O valor de um fato que a política comparou (`null`: sem dado). */
export const PolicyFactValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type PolicyFactValue = z.infer<typeof PolicyFactValue>;

/** Uma condição da regra que não valeu: o que a regra pedia e o que a política observou. */
export const PolicyFailedCondition = z.strictObject({
  fact: z.string(),
  op: z.enum(['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'in']),
  expected: z.union([PolicyFactValue, z.array(PolicyFactValue)]),
  observed: PolicyFactValue,
});
export type PolicyFailedCondition = z.infer<typeof PolicyFailedCondition>;

export const POLICY_DECISIONS = ['ALLOW', 'REQUIRE_APPROVAL', 'DENY'] as const;
export const PolicyDecisionKind = z.enum(POLICY_DECISIONS);

/** Uma avaliação da política, como foi gravada (`policy_decisions`): imutável, com os números exatos que decidiram. */
export const PolicyDecisionView = z.strictObject({
  id: Uuid,
  /** `request`: quando a proposta chegou. `approval`: a reavaliação com fatos frescos no instante em que o dono aprovou. */
  moment: z.enum(['request', 'approval']),
  decision: PolicyDecisionKind,
  ruleIds: z.array(z.string()).min(1),
  /** A frase do motor, em português: por que decidiu assim. */
  reason: z.string(),
  failed: z.array(PolicyFailedCondition),
  facts: z.record(z.string(), PolicyFactValue),
  /** Identifica o conjunto de regras que decidiu (hash do conteúdo). */
  policyVersion: z.string(),
  evaluatedAt: IsoDateTime,
});
export type PolicyDecisionView = z.infer<typeof PolicyDecisionView>;

/** Um conceito da rodada como o dono o lê no cartão (ADR-043): as cinco dimensões, o modo de produção, a duração e os três ganchos. */
export const RoundConceptSummary = z.strictObject({
  id: z.string(),
  /** `new`: conceito novo. `iteration`: melhora um conceito que já existe. */
  type: z.enum(['new', 'iteration']),
  angle: z.string(),
  format: z.string(),
  persona: z.string(),
  setting: z.string(),
  proofType: z.string(),
  productionMode: ProductionMode,
  lengthSeconds: z.number().int().min(1),
  hooks: z.array(
    z.strictObject({
      id: z.string(),
      /** O tipo do gancho (pergunta, afirmação ousada...), como o A6 o escreveu. */
      type: z.string(),
      /** A fala dos primeiros segundos; vazia num gancho só visual (o `visual` diz o que se vê). */
      line: z.string(),
      visual: z.string(),
    }),
  ),
});
export type RoundConceptSummary = z.infer<typeof RoundConceptSummary>;

/** Uma imagem da página como o dono a lê no cartão (a dos ativos, M5b, e a de publicar, M12). */
export const PageAssetSummary = z.strictObject({
  id: Uuid,
  slot: z.string(),
  kind: z.enum(['image', 'infographic', 'gif']),
  section: z.string(),
  purpose: z.string(),
  alt: z.string(),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  provenance: z.enum(['authentic', 'edited', 'ai_generated']),
  /** A foto REAL do produto de que o ativo partiu (o dono a vê ao lado). */
  referenceUrl: z.string(),
  costUsdMicros: MicroUsd.nullable(),
});
export type PageAssetSummary = z.infer<typeof PageAssetSummary>;

/** O que está sendo decidido, resumido por tipo de ação (cresce com os marcos). */
export const ApprovalSummary = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('publish_page'),
    htmlArtifactId: Uuid,
    /** `null` se o artefato não pôde ser lido. */
    bytes: z.number().int().min(0).nullable(),
    sections: z.array(z.string()),
    /** O veredicto do Auditor sobre ESTE HTML (`NONE`: não há veredicto para ele). */
    verdict: z.enum(['PASS', 'REWORK', 'BLOCK', 'NONE']),
    issueCount: z.number().int().min(0),
    /**
     * As imagens da página que entram com ela (M12; ADR-054 ponto 6: a porta 3 foi unida à porta 4). O dono as vê AQUI, ao aprovar a página;
     * `null` se não puderam ser lidas, `[]` se a página segue só com as fotos do produto.
     */
    assets: z.array(PageAssetSummary).nullable(),
  }),
  z.strictObject({
    kind: z.literal('creative_round'),
    briefArtifactId: Uuid,
    /** `null` se o brief não pôde ser lido (o cartão diz isso e não mostra roteiro nenhum). */
    concepts: z.array(RoundConceptSummary).nullable(),
    videos: z.number().int().min(0),
    /** Segundos de vídeo da rodada inteira (a soma de cada vídeo gerado). */
    totalSeconds: z.number().int().min(0),
    providers: z.array(VideoProviderId),
    /** O pior caso da rodada inteira (a mesma conta do diálogo "Pedir criativos"). */
    worstCaseCents: NonNegativeCents,
    /** Os três tetos do dono e o que o dia já gastou; `null` onde ele ainda não definiu (sem teto, nenhum vídeo é gerado, INV-011). */
    caps: z.strictObject({
      perVideoCents: NonNegativeCents.nullable(),
      dailyCents: NonNegativeCents.nullable(),
      perProductMicros: MicroUsd.nullable(),
      spentTodayCents: NonNegativeCents,
    }),
    /** O veredicto do Auditor sobre os roteiros DESTE brief (`NONE`: não há veredicto para ele). */
    verdict: z.enum(['PASS', 'REWORK', 'BLOCK', 'NONE']),
    issueCount: z.number().int().min(0),
  }),
  z.strictObject({
    kind: z.literal('competitor_set'),
    candidatesArtifactId: Uuid,
    /** Quem anuncia o produto, na ordem do cartão: o número `i+1` é o que o dono marca. `null` se o pacote não pôde ser lido. */
    competitors: z
      .array(
        z.strictObject({
          url: z.string(),
          name: z.string(),
          platform: z.string(),
          /** Há quantos dias anuncia; `null` se a fonte não disse. */
          daysRunning: z.number().int().min(0).nullable(),
          adFormat: z.enum(['image', 'video', 'unknown']),
          offer: z.string().nullable(),
        }),
      )
      .nullable(),
  }),
  z.strictObject({
    kind: z.literal('asset_set'),
    copyArtifactId: Uuid,
    /** Os ativos gerados, na ordem do cartão: o número `i+1` é o que o dono marca. `null` se não puderam ser lidos. */
    assets: z.array(PageAssetSummary).nullable(),
  }),
  /**
   * Um resultado terminal do fluxo que virou cartão (M12; ADR-054 ponto 6): qual agente parou, a pergunta e o que falta, em texto (dado de
   * agente, INV-004). Aprovar pede a repetição da execução ("já resolvi"); rejeitar deixa parado. `department` é onde o System Control o mostra.
   */
  z.strictObject({
    kind: z.literal('outcome'),
    outcome: z.enum(['ASK_OWNER', 'NEEDS_DATA', 'KIT_ONLY', 'THIN_FACTS']),
    agent: z.string(),
    message: z.string(),
    missing: z.array(z.string()),
    department: z.string(),
    runId: Uuid,
  }),
  /**
   * "Aprender isto?" (M11; ADR-049 §3): a revisão que o Instrutor propôs, em português curto e com o diff. `decision` diz o que aconteceu com
   * ela (aplicada ou rejeitada, pelo dono ou pela regressão) e `regression`, qual caso antigo voltaria a falhar (T-1107).
   */
  z.strictObject({
    kind: z.literal('agent_revision'),
    revisionId: Uuid,
    agent: z.string(),
    revisionKind: z.enum(['lesson', 'edit', 'create', 'disable', 'enable']),
    scope: z.enum(['product', 'category', 'agent', 'all']),
    scopeRef: z.string().nullable(),
    rule: z.string().nullable(),
    ownerSummary: z.string(),
    changes: z.array(z.strictObject({ path: z.string(), before: z.string(), after: z.string() })),
    testCase: z
      .strictObject({ input: z.string(), mustNot: z.string(), expected: z.string() })
      .nullable(),
    revertsRevisionId: Uuid.nullable(),
    decision: z
      .strictObject({
        decision: z.enum(['applied', 'rejected']),
        reason: z.enum(['owner', 'regression']),
        decidedAt: IsoDateTime,
      })
      .nullable(),
    regression: z.strictObject({ caseId: Uuid, input: z.string(), mustNot: z.string() }).nullable(),
  }),
  /**
   * A decisão que um agente criado pela tela pede (`agent.owner_decision`; T-1109): o que ele propõe, por quê, as três linhas para o dono, a
   * evidência e as premissas. Texto de agente: a tela mostra como texto, nunca como HTML. Aprovar só registra a decisão (nada é executado).
   */
  z.strictObject({
    kind: z.literal('agent_proposal'),
    agent: z.string(),
    agentName: z.string(),
    title: z.string(),
    proposal: z.string(),
    rationale: z.string(),
    ownerNote: z.array(z.string()),
    evidence: z.array(z.string()),
    assumptions: z.array(z.string()),
  }),
  /**
   * "Defina o corte do teste" (M12; ADR-055 §5; T-1210): os números medidos de um produto em teste para o dono escolher o corte. A tela mostra
   * os valores e aponta para Ajustes, onde ele define os três parâmetros com a passkey. Aprovar só reconhece; nada é gasto (INV-011).
   */
  z.strictObject({
    kind: z.literal('test_cutoff'),
    spendCents: NonNegativeCents,
    purchases: z.number().int().min(0),
    /** CPA em centavos; `null` sem compra. */
    cpaCents: NonNegativeCents.nullable(),
    /** ROAS em milésimos (3330 = 3,33×); `null` sem gasto. */
    roasMilli: z.number().int().min(0).nullable(),
    daysInTest: z.number().int().min(0),
    /** As chaves de `limits` a definir na tela Ajustes. */
    limitKeys: z.array(z.string()),
  }),
  /**
   * A resposta a uma dúvida pré-venda que o dono vai aprovar (M12; ADR-055 §6; T-1211): a pergunta do cliente (DADO, INV-004) e a resposta em
   * inglês. Aprovar manda o executor enviar em modo FALSO; rejeitar deixa parado. Nada vai a cliente real no M12.
   */
  z.strictObject({
    kind: z.literal('retention_reply'),
    question: z.string(),
    reply: z.string(),
    market: z.string(),
  }),
  z.strictObject({ kind: z.literal('generic') }),
]);
export type ApprovalSummary = z.infer<typeof ApprovalSummary>;

export const ApprovalProductRef = z.strictObject({
  id: Uuid,
  title: z.string(),
  stage: ProductStage,
});

export const APPROVAL_DECISIONS = ['approve', 'reject', 'defer'] as const;
export const ApprovalDecision = z.enum(APPROVAL_DECISIONS);
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

export const ApprovalCard = z.strictObject({
  /** O "#214" do cartão. */
  shortCode: z.number().int().positive(),
  approvalId: Uuid,
  proposalId: Uuid,
  status: ProposalStatus,
  actionType: z.string(),
  risk: Risk,
  moneyAtRiskCents: NonNegativeCents,
  /** A justificativa de quem propôs. */
  rationale: z.string(),
  requestedAt: IsoDateTime,
  /** O prazo: passado, a proposta expira e nada acontece (INV-011). */
  expiresAt: IsoDateTime,
  /** A resposta do dono; `defer` não fecha o cartão. */
  decision: ApprovalDecision.nullable(),
  decidedAt: IsoDateTime.nullable(),
  decidedVia: Channel.nullable(),
  note: z.string().nullable(),
  /** Os números marcados no cartão dos concorrentes (D-20) ou dos ativos (M5b); `null` nos outros cartões e enquanto não aprovou. */
  selection: z.array(z.number().int().min(1).max(8)).nullable(),
  /** Quantas vezes ainda dá para adiar. */
  defersLeft: z.number().int().min(0),
  /** Aprovar exige a passkey nos últimos 5 minutos (valor em risco acima do limite, §11.2). */
  strongRequired: z.boolean(),
  product: ApprovalProductRef.nullable(),
  runId: Uuid.nullable(),
  summary: ApprovalSummary,
  /** As avaliações da política, da mais antiga para a mais nova (pedido e, se houve, a reavaliação da aprovação). */
  policy: z.array(PolicyDecisionView),
});
export type ApprovalCard = z.infer<typeof ApprovalCard>;

export const APPROVAL_LIST_FILTERS = ['open', 'decided', 'all'] as const;
export const APPROVALS_DEFAULT_LIMIT = 50;
export const APPROVALS_MAX_LIMIT = 100;

export const ApprovalListQuery = z.object({
  /** `open`: esperando o dono. `decided`: já respondidos, vencidos ou anulados. */
  status: z.enum(APPROVAL_LIST_FILTERS).default('open'),
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/, 'cursor inválido')
    .optional(),
  limit: z.coerce.number().int().min(1).max(APPROVALS_MAX_LIMIT).default(APPROVALS_DEFAULT_LIMIT),
});
export type ApprovalListQuery = z.infer<typeof ApprovalListQuery>;

export const ApprovalPage = z.strictObject({
  items: z.array(ApprovalCard),
  nextCursor: z.string().nullable(),
});
export type ApprovalPage = z.infer<typeof ApprovalPage>;

// --- Decidir ------------------------------------------------------------------------------------

export const ApprovalDecisionRequest = z.strictObject({
  decision: ApprovalDecision,
  note: z.string().trim().max(500).default(''),
  /**
   * Só no cartão dos concorrentes (D-20), ao aprovar: os números (1, 2, …) dos concorrentes que o dono marcou. Omitido = todos os
   * listados. Em qualquer outro cartão, ou ao rejeitar/adiar, é recusado.
   */
  selection: z.array(z.number().int().min(1).max(8)).min(1).max(8).optional(),
});
export type ApprovalDecisionRequest = z.infer<typeof ApprovalDecisionRequest>;

/**
 * `voided`: você aprovou, mas a política, rodando de novo com fatos frescos, anulou a aprovação (§9.4). A proposta fica
 * `denied`, o motivo vem em `reason` e nada será executado.
 */
export const ApprovalDecisionResponse = z.strictObject({
  outcome: z.enum(['approved', 'rejected', 'deferred', 'voided']),
  shortCode: z.number().int().positive(),
  proposalId: Uuid,
  proposalStatus: ProposalStatus,
  expiresAt: IsoDateTime,
  reason: z.string().nullable(),
  ruleIds: z.array(z.string()),
});
export type ApprovalDecisionResponse = z.infer<typeof ApprovalDecisionResponse>;

// --- Proposta -----------------------------------------------------------------------------------

export const ProposalActionView = z.strictObject({
  id: Uuid,
  executor: z.string(),
  status: z.enum(['started', 'succeeded', 'failed', 'rolled_back']),
  externalRef: z.string().nullable(),
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
  error: z.string().nullable(),
  /** Há como desfazer (o `rollback` registrado não é `{"kind":"none"}`). */
  reversible: z.boolean(),
});

export const ProposalDetail = z.strictObject({
  id: Uuid,
  runId: Uuid.nullable(),
  proposedBy: z.string(),
  actionType: z.string(),
  target: z.record(z.string(), z.unknown()),
  payload: z.record(z.string(), z.unknown()),
  rationale: z.string(),
  risk: Risk,
  moneyAtRiskCents: NonNegativeCents,
  status: ProposalStatus,
  expiresAt: IsoDateTime,
  createdAt: IsoDateTime,
  decisions: z.array(PolicyDecisionView),
  approval: z
    .strictObject({
      shortCode: z.number().int().positive(),
      requestedAt: IsoDateTime,
      expiresAt: IsoDateTime,
      decision: ApprovalDecision.nullable(),
      decidedAt: IsoDateTime.nullable(),
      decidedVia: Channel.nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  /** A execução (X1 em diante, M3). Antes disso é sempre `null`. */
  action: ProposalActionView.nullable(),
});
export type ProposalDetail = z.infer<typeof ProposalDetail>;
