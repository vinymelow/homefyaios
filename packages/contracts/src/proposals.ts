/**
 * O alvo e o payload de cada tipo de proposta (IMPLEMENTATION.md §5.4 e §10.1): o contrato entre quem propõe (agentes,
 * motores, o orquestrador) e quem executa (X1 a X5, a partir do M3). Ação sem contrato aqui não vira proposta (INV-005).
 * Fora do índice principal: o Jarvis não precisa destes schemas. Uso: `import { PROPOSAL_CONTRACTS } from '@homefy/contracts/proposals'`.
 */
import { z } from 'zod';
import { AdLevel } from './ads';
import { VideoProviderId } from './creatives';
import { ImageProviderId } from './page-assets';
import { RetentionFlow } from './agents/retention-draft';
import { IgShortcode, MetaObjectId, SocialPlatform, SocialProductLink } from './social';
import { MicroUsd, NonNegativeCents, Platform, ShopifyGid, Uuid, type Risk } from './primitives';

const strict = z.strictObject;

/** Publicar a página (descrição em HTML) de um produto. O HTML a publicar é o do artefato, já sanitizado e auditado. */
export const PublishPageTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
  /** `null` enquanto o produto ainda não existe na Shopify (envio novo). */
  shopifyGid: ShopifyGid('Product').nullable(),
});
export const PublishPagePayload = strict({
  productId: Uuid,
  htmlArtifactId: Uuid,
});

/**
 * Criar o produto na loja como RASCUNHO (ADR-059, RECONCILIATION G-202): o alvo é um produto que AINDA NÃO existe na Shopify
 * (`shopifyGid` é sempre `null`; um produto que já existe recebe a descrição pelas ações de página). O payload é o da página:
 * o rascunho nasce com o título do produto e o HTML auditado. Nunca nasce ativo (INV-006) e sempre passa pelo dono (POL-DRAFT-001).
 */
export const CreateDraftProductTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
  shopifyGid: z.null(),
});
export const CreateDraftProductPayload = strict({
  productId: Uuid,
  htmlArtifactId: Uuid,
});

/**
 * A etiqueta que o rascunho carrega na loja (ADR-059 ponto 3): `alfred-proposal-<id da proposta>`. É por ela que o executor
 * acha um rascunho já criado (em vez de criar outro) e que o sincronizador liga o produto novo da loja ao produto do Alfred.
 * Só letras minúsculas, números e hífen: entra numa expressão de busca da Shopify.
 */
export const DRAFT_PRODUCT_TAG_PREFIX = 'alfred-proposal-';
export const draftProductTag = (proposalId: string): string =>
  `${DRAFT_PRODUCT_TAG_PREFIX}${proposalId.toLowerCase()}`;
/** O id da proposta que uma etiqueta de rascunho carrega, ou `null` se a etiqueta não é uma delas. */
export function proposalOfDraftTag(tag: string): string | null {
  if (!tag.startsWith(DRAFT_PRODUCT_TAG_PREFIX)) return null;
  const parsed = Uuid.safeParse(tag.slice(DRAFT_PRODUCT_TAG_PREFIX.length));
  return parsed.success ? parsed.data : null;
}

/**
 * Reverter uma publicação (RECONCILIATION G-65, ADR-036 ponto 6). A reversão é uma ação como as outras: nasce de uma proposta do
 * dono (passkey recente), passa pela política e é cumprida pelo executor. O alvo é o produto, que já existe na loja.
 */
export const RevertPageTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
  shopifyGid: ShopifyGid('Product'),
});
export const RevertPagePayload = strict({
  /** A ação (`actions.id`) que se desfaz: a última bem-sucedida do produto. */
  actionId: Uuid,
  /** Segue mesmo que a loja tenha sido editada depois da publicação (a segunda confirmação do Jarvis, INV-006). */
  force: z.boolean(),
});

/**
 * Gerar UM vídeo (M5; ADR-041 ponto 3, G-103). O alvo é o criativo (a linha de `creatives` que o motor gravou a partir do brief
 * auditado); o roteiro, o produto e o provedor de verdade são lidos dele pelo X5, e o payload leva só o que a política precisa
 * conferir ao propor e o X5 repete ao executar: o provedor, a duração e a estimativa em micro-dólares (INV-010).
 */
export const VideoGenerateTarget = strict({
  type: z.literal('creative'),
  creativeId: Uuid,
  productId: Uuid,
});
export const VideoGeneratePayload = strict({
  creativeId: Uuid,
  provider: VideoProviderId,
  lengthSeconds: z.number().int().min(1).max(120),
  estimateUsdMicros: MicroUsd,
});

/**
 * Aprovar uma RODADA de criativos antes de gerar qualquer vídeo (M5; ADR-043, a porta 4 da D-10). O alvo é o produto. O payload leva o
 * brief que o dono viu (a aprovação vale para ESSA versão do brief) e o que a rodada custa no PIOR caso, em micro-dólar inteiro e em
 * centavos arredondados para cima (INV-010): o cartão diz a ordem de grandeza, e o dinheiro de cada vídeo continua sendo medido pelos
 * três tetos, vídeo a vídeo.
 */
export const ApproveRoundTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
});
export const ApproveRoundPayload = strict({
  briefArtifactId: Uuid,
  concepts: z.number().int().min(1),
  hooksPerConcept: z.number().int().min(1),
  /** Os vídeos que a rodada gera: um por (conceito, gancho) e por provedor, sem os conceitos de criador de verdade. */
  videos: z.number().int().min(1),
  providers: z.array(VideoProviderId).min(1),
  worstCaseUsdMicros: MicroUsd,
  worstCaseCents: NonNegativeCents,
});

/**
 * Gerar UMA imagem da página (M5b; ADR-046 ponto 3). O alvo é o ativo (a linha de `page_assets` que o motor gravou a partir do roteiro visual
 * do A3); a referência, o tamanho e o produto são lidos dele pelo X5, e o payload leva só o que a política precisa conferir ao propor e o X5
 * repete ao executar: o provedor, o tamanho e a estimativa em micro-dólares (INV-010).
 */
export const ImageGenerateTarget = strict({
  type: z.literal('page_asset'),
  assetId: Uuid,
  productId: Uuid,
});
export const ImageGeneratePayload = strict({
  assetId: Uuid,
  provider: ImageProviderId,
  width: z.number().int().min(256).max(4096),
  height: z.number().int().min(256).max(4096),
  estimateUsdMicros: MicroUsd,
});

/**
 * Aprovar os ATIVOS da página antes de o A4 montá-la (M5b; ADR-046 ponto 6, a porta dos ativos). O alvo é o produto. O payload leva os ativos que o
 * dono viu, na ordem (`assetIds[i]` é o número `i+1` do cartão): a escolha dele é um subconjunto desses números, e só os marcados entram.
 */
export const ApproveAssetsTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
});
export const ApproveAssetsPayload = strict({
  /** A cópia (CopyDoc) cujo roteiro visual originou os ativos. */
  copyArtifactId: Uuid,
  assetIds: z.array(Uuid).min(1).max(8),
});

/**
 * Aprovar a lista de CONCORRENTES antes de extrair qualquer página (D-20, ADR-044 §5, a porta dos concorrentes). O alvo é o produto. O
 * payload leva a lista que o dono viu, na ordem (`urls[i]` é o número `i+1` do cartão): a escolha dele é um subconjunto desses números, e
 * a aprovação nunca vale para uma página que não estava no cartão.
 */
export const ApproveCompetitorsTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
});
export const ApproveCompetitorsPayload = strict({
  /** O pacote da fase `candidates` que o dono viu. */
  candidatesArtifactId: Uuid,
  urls: z.array(z.string().max(2000)).min(1).max(8),
});

/**
 * Anúncios (M6; ADR-047; IMPLEMENTATION.md §10.10). Criar é sempre RASCUNHO PAUSADO (INV-006): o alvo é o produto e o payload aponta o plano
 * (`AdTestPlan`) que o dono viu; o X2 cria campanha, conjuntos e anúncios pausados, com orçamento diário explícito dentro do teto.
 */
export const CreatePausedTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
});
export const CreatePausedPayload = strict({
  /** O artefato `ad_plan` (saída validada do A7) de que a criação parte. */
  planArtifactId: Uuid,
  /** A conta de anúncios (`ad_accounts.external_id`) onde o rascunho nasce. */
  accountExternalId: z.string().min(1).max(64),
});

/** Ativar, pausar ou mudar o orçamento miram UMA entidade da plataforma. */
export const AdEntityTarget = strict({
  type: z.literal('ad_entity'),
  platform: Platform,
  level: AdLevel,
  externalId: z.string().min(1).max(64),
});
export const ActivatePayload = strict({
  /** O rótulo de IA do criativo está confirmado (P2): sem isso a política nega a ativação (ADR-047 ponto 2). */
  aiLabelConfirmed: z.boolean(),
});
export const PausePayload = strict({
  reason: z.string().min(1).max(300),
});
export const BudgetChangePayload = strict({
  /** O orçamento diário de agora e o pedido, em centavos de USD: a política confere o teto sobre o valor novo. */
  fromCents: NonNegativeCents,
  toCents: NonNegativeCents,
  reason: z.string().min(1).max(300),
});

/**
 * Aplicar uma revisão de agente (M11; ADR-049 §3; o cartão "Aprender isto?"). O alvo é a revisão (`agent_revisions`); quem propõe é o Instrutor
 * (`agent:A10`, e só isto, `proposals_instructor_only_learns`). O efeito é a própria aprovação: a API grava a decisão `applied` depois de rodar
 * os casos de regressão do agente com a camada nova (T-1107). Nada vai a público e nada gasta; o risco é o comportamento dos agentes.
 */
export const ApplyRevisionTarget = strict({
  type: z.literal('agent_revision'),
  revisionId: Uuid,
  agent: z.string().regex(/^(A[0-9]|U(0[1-9]|[1-9][0-9]))$/),
});
export const ApplyRevisionPayload = strict({
  revisionId: Uuid,
  agent: z.string().regex(/^(A[0-9]|U(0[1-9]|[1-9][0-9]))$/),
  kind: z.enum(['lesson', 'edit', 'create', 'disable', 'enable']),
  scope: z.enum(['product', 'category', 'agent', 'all']),
  scopeRef: z.string().min(1).max(64).nullable(),
});

/**
 * A decisão que um agente criado pela tela pede ao dono (M11; ADR-049 §7; T-1109): o `AgentProposal` dele vira cartão pela política
 * (POL-AGENT-001), mas NÃO tem alvo nem payload de executor. Aprovar só registra a sua decisão; nada é publicado, gasto nem escrito (INV-001).
 * Quem propõe é só o agente da tela (`agent:U01`…, `proposals_custom_agent_only_asks`).
 */
export const OwnerDecisionTarget = strict({
  type: z.literal('agent'),
  agent: z.string().regex(/^U(0[1-9]|[1-9][0-9])$/),
});
export const OwnerDecisionPayload = strict({
  agent: z.string().regex(/^U(0[1-9]|[1-9][0-9])$/),
  title: z.string().min(1).max(160),
  proposal: z.string().min(1).max(600),
  rationale: z.string().min(1).max(1_200),
  /** As três linhas para o dono (o que é, por quê, o que fazer). */
  ownerNote: z.array(z.string().min(1).max(600)).length(3),
  evidence: z.array(z.string().min(1).max(300)).max(10),
  assumptions: z.array(z.string().min(1).max(600)).max(10),
});

/**
 * Um resultado terminal do fluxo de venda que vira CARTÃO em vez de travar em silêncio (M12; ADR-054 ponto 6; T-1207): a decisão do A1
 * (`ASK_OWNER`, `KIT_ONLY`, `NEEDS_DATA`) ou o status do A3 (`THIN_FACTS`). O orquestrador (origem `system`) grava a proposta ao parar a
 * execução; o payload traz a pergunta e o que falta, em texto (dado de agente, INV-004). O efeito é a própria aprovação: aprovar diz "já resolvi,
 * rode de novo" (a API emite `run.control_requested` com `retry`, o mesmo pedido do botão Repetir); rejeitar deixa a execução parada. Nada é
 * publicado nem gasto fora do teto do fluxo (INV-001, INV-011).
 */
export const TERMINAL_OUTCOMES = ['ASK_OWNER', 'NEEDS_DATA', 'KIT_ONLY', 'THIN_FACTS'] as const;
export const TerminalOutcome = z.enum(TERMINAL_OUTCOMES);
export type TerminalOutcome = z.infer<typeof TerminalOutcome>;
export const ResolveOutcomeTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
  runId: Uuid,
});
export const ResolveOutcomePayload = strict({
  outcome: TerminalOutcome,
  /** O agente que parou o fluxo (`A1`, `A3`). */
  agent: z.string().regex(/^A[0-9]$/),
  /** A pergunta ou o motivo, como o orquestrador o escreveu para o dono (`describeOutcome`). */
  message: z.string().min(1).max(1_000),
  /** O que falta para seguir (perguntas abertas, dados que só o dono dá, fatos que faltam). Texto de agente: só texto. */
  missing: z.array(z.string().min(1).max(300)).max(20),
  /** O departamento do System Control em que o cartão aparece (o A3 é do Generate 1; o A1, do Research). */
  department: z.enum([
    'research',
    'generate_1',
    'page_builder',
    'generate_2',
    'ads_test',
    'ads_scale',
    'retention',
  ]),
});

/**
 * "Defina o corte do teste" (M12; ADR-055 §5; T-1210): o cartão que o motor teste→escala abre no PRIMEIRO produto com dados reais quando os três
 * parâmetros do corte ainda estão vazios. Mostra os números medidos (gasto, compras, CPA, ROAS, dias em teste) para você escolher, e aponta para a
 * tela Ajustes, onde você define os parâmetros com a passkey (PUT /api/limits; a escolha mais simples: nenhum executor novo, G-192). Aprovar só
 * reconhece; nada é publicado nem gasto. Enquanto o corte não existir, nenhum veredicto sai (INV-011).
 */
export const DefineTestCutoffTarget = strict({
  type: z.literal('product'),
  productId: Uuid,
});
export const DefineTestCutoffPayload = strict({
  /** Os números medidos da janela de teste, já inteiros (INV-010). */
  spendCents: NonNegativeCents,
  purchases: z.number().int().min(0).safe(),
  /** CPA em centavos; `null` sem compra. ROAS em milésimos (3330 = 3,33×); `null` sem gasto. */
  cpaCents: NonNegativeCents.nullable(),
  roasMilli: z.number().int().min(0).safe().nullable(),
  daysInTest: z.number().int().min(0).safe(),
  /** As chaves de `limits` que o dono precisa definir (a tela Ajustes as mostra). */
  limitKeys: z.array(z.string().min(1).max(60)).min(1).max(8),
});

/**
 * Enviar a resposta a uma dúvida pré-venda (M12; ADR-055 §6; T-1211). SEMPRE falso no M12 (CONNECTORS_MODE=fake), nunca a de verdade: o executor
 * registra o envio falso e grava `retention.reply.sent`. Nasce só depois da aprovação do dono (POL-RETENTION-REPLY-001, nível 4).
 */
export const SendReplyTarget = strict({
  type: z.literal('retention_reply'),
  replyId: Uuid,
  signalId: Uuid,
});
export const SendReplyPayload = strict({
  market: z.enum(['US', 'CA', 'GB', 'NZ', 'AU']),
});

/**
 * Criar o rascunho de um e-mail do A9 no Klaviyo (T-730; ADR-071; RECONCILIATION C-23): o executor X3 cria os templates e, se for campanha, a
 * campanha em RASCUNHO. Nunca agenda nem envia (P5 é do dono). Nasce só com a aprovação do dono (POL-KLAVIYO-001, nível 4).
 */
export const KlaviyoDraftTarget = strict({
  type: z.literal('retention_draft'),
  draftId: Uuid,
});
export const KlaviyoDraftPayload = strict({
  flow: RetentionFlow,
  version: z.number().int().min(1).safe(),
  emails: z.number().int().min(1).max(6),
});

/**
 * Ligar um post (Reel) a um produto (M15; ADR-073 ponto 2): aprovado o cartão, quem comenta a palavra no post recebe na DM o link deste produto.
 * O link é montado pela API a partir do catálogo, com a UTM do calendário; nunca vem do comentário (INV-004). O X6 grava a ligação; nada vai à
 * Meta neste passo. Nasce só com a aprovação do dono (POL-SOCIAL-001, nível 4).
 */
/** O post pelo id da Meta: o alvo de desligar (sempre nasce de uma ligação gravada) e o de ligar quando o id é conhecido. */
export const SocialPostIdTarget = strict({
  type: z.literal('social_post'),
  platform: SocialPlatform,
  postId: MetaObjectId,
});
export const SocialPostTarget = z.union([
  SocialPostIdTarget,
  /**
   * Um Reel do Instagram colado só pelo link (G-243): o alvo leva o código do link e o X6 acha o id na conta ao executar. A ligação gravada
   * e os eventos levam sempre o id achado.
   */
  strict({
    type: z.literal('social_post'),
    platform: z.literal('instagram'),
    shortcode: IgShortcode,
  }),
]);
export type SocialPostTarget = z.infer<typeof SocialPostTarget>;
export const SocialLinkPayload = strict({
  productId: Uuid,
  link: SocialProductLink,
  postUrl: z
    .url({ protocol: /^https$/ })
    .max(400)
    .nullable(),
});
/** Desligar a ligação de um post (ADR-073 ponto 4): as DMs seguintes param. Só reduz o que sai, então a política a libera sozinha (POL-SOCIAL-002). */
export const SocialUnlinkPayload = strict({
  linkId: Uuid,
});

/**
 * Como cada tipo de ação se cumpre. `executor`: um executor (X1 a X5) escreve no mundo e grava o `rollback_ref` (INV-003). `approval`:
 * a própria aprovação é o efeito e ninguém executa nada (ADR-043); a proposta fica em `approved` e o varredor de prazos não a vence,
 * porque vencer uma proposta cujo efeito já aconteceu faria o cartão decidido mudar para "venceu sem resposta".
 */
export const PROPOSAL_EXECUTIONS = ['executor', 'approval'] as const;
export type ProposalExecution = (typeof PROPOSAL_EXECUTIONS)[number];

export const PROPOSAL_CONTRACTS = {
  'shopify.publish_page': {
    target: PublishPageTarget,
    payload: PublishPagePayload,
    /** Risco de partida; a política pode exigir mais, nunca menos. */
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** A descrição de um produto em RASCUNHO na loja (nível de autonomia inicial 2, §10.2): mesmo alvo e mesmo payload. */
  'shopify.update_description': {
    target: PublishPageTarget,
    payload: PublishPagePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** O rascunho de um produto que ainda não existe na loja (ADR-059): sempre com o cartão do dono; a remoção é manual. */
  'shopify.create_draft_product': {
    target: CreateDraftProductTarget,
    payload: CreateDraftProductPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  'shopify.revert_page': {
    target: RevertPageTarget,
    payload: RevertPagePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** Nada vai a público; o risco é o dinheiro, e quem o limita são os três tetos de `limits` (POL-VIDEO-001, POL-LIMITS-001). */
  'video.generate': {
    target: VideoGenerateTarget,
    payload: VideoGeneratePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** Nada vai a público; o risco é o dinheiro, e quem o limita são os tetos de `limits` (POL-IMAGE-001, POL-LIMITS-001). */
  'image.generate': {
    target: ImageGenerateTarget,
    payload: ImageGeneratePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** A porta dos ativos: o dono vê as imagens ao lado da referência ANTES de o A4 montar a página. Aprovar não gasta nada e não escreve em lugar nenhum (POL-ASSETS-001). */
  'page.approve_assets': {
    target: ApproveAssetsTarget,
    payload: ApproveAssetsPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'approval' satisfies ProposalExecution,
  },
  /** A porta 4 (D-10): o dono vê os conceitos e os roteiros ANTES de qualquer vídeo. Aprovar não gasta nada e não escreve em lugar nenhum (POL-ROUND-001). */
  'creatives.approve_round': {
    target: ApproveRoundTarget,
    payload: ApproveRoundPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'approval' satisfies ProposalExecution,
  },
  /** A porta dos concorrentes (D-20): a extração só roda nos que o dono marcar. Aprovar não gasta nada e não escreve em lugar nenhum (POL-COMPETITORS-001). */
  'research.approve_competitors': {
    target: ApproveCompetitorsTarget,
    payload: ApproveCompetitorsPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'approval' satisfies ProposalExecution,
  },
  /** O cartão "Aprender isto?" (M11): aplicar não publica nem gasta; exige o dono (POL-LEARN-001) e, no Jarvis, a passkey recente. */
  'agent.apply_revision': {
    target: ApplyRevisionTarget,
    payload: ApplyRevisionPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'approval' satisfies ProposalExecution,
  },
  /** A decisão pedida por um agente criado pela tela (T-1109): aprovar só registra; ninguém executa nada (POL-AGENT-001). */
  'agent.owner_decision': {
    target: OwnerDecisionTarget,
    payload: OwnerDecisionPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'approval' satisfies ProposalExecution,
  },
  /** Um resultado terminal do fluxo vira cartão (M12; ADR-054 ponto 6): aprovar pede a repetição da execução; nada é publicado nem gasto (POL-OUTCOME-001). */
  'product.resolve_outcome': {
    target: ResolveOutcomeTarget,
    payload: ResolveOutcomePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'approval' satisfies ProposalExecution,
  },
  /** "Defina o corte do teste" (M12; ADR-055 §5): aprovar só reconhece; o dono define os parâmetros na tela Ajustes. Nada é gasto (POL-TESTCUTOFF-001). */
  'product.define_test_cutoff': {
    target: DefineTestCutoffTarget,
    payload: DefineTestCutoffPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'approval' satisfies ProposalExecution,
  },
  /** Cria o rascunho PAUSADO do teste (X2). Nada vai ao ar; o risco é o gasto futuro, e quem o limita são os tetos de `limits` (POL-LIMITS-001, POL-ADS-001). */
  'ads.create_paused': {
    target: CreatePausedTarget,
    payload: CreatePausedPayload,
    risk: 'medium' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** Ativar é a ação que gasta dinheiro de verdade: nunca automática no M6, sempre cartão do dono (POL-ADS-001). */
  'ads.activate': {
    target: AdEntityTarget,
    payload: ActivatePayload,
    risk: 'high' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** Pausar só reduz o gasto: é a única ação de anúncio que o kill switch 2 deixa passar. */
  'ads.pause': {
    target: AdEntityTarget,
    payload: PausePayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  'ads.budget_change': {
    target: AdEntityTarget,
    payload: BudgetChangePayload,
    risk: 'high' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** Enviar (falso) a resposta a uma dúvida pré-venda, depois da aprovação do dono (M12; ADR-055 §6; POL-RETENTION-REPLY-001). */
  'retention.send_reply': {
    target: SendReplyTarget,
    payload: SendReplyPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** O rascunho no Klaviyo (T-730; ADR-071): nada vai a cliente; enviar e agendar continuam do dono, no Klaviyo. */
  'retention.klaviyo_draft': {
    target: KlaviyoDraftTarget,
    payload: KlaviyoDraftPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** Ligar um post a um produto (M15; ADR-073): o X6 grava a ligação; as DMs seguem as guardas do envio. */
  'social.link_post': {
    target: SocialPostTarget,
    payload: SocialLinkPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
  /** Desligar um post (M15; ADR-073 ponto 4): nada sai mais por ele. */
  'social.unlink_post': {
    target: SocialPostIdTarget,
    payload: SocialUnlinkPayload,
    risk: 'low' satisfies z.infer<typeof Risk>,
    execution: 'executor' satisfies ProposalExecution,
  },
} as const;

export type ProposalActionType = keyof typeof PROPOSAL_CONTRACTS;
export const PROPOSAL_ACTION_TYPES = Object.keys(PROPOSAL_CONTRACTS) as ProposalActionType[];

export const isProposalAction = (action: string): action is ProposalActionType =>
  Object.hasOwn(PROPOSAL_CONTRACTS, action);

/** Os tipos de ação cujo efeito é a própria aprovação (nenhum executor os cumpre). */
export const APPROVAL_ONLY_ACTIONS: readonly ProposalActionType[] = PROPOSAL_ACTION_TYPES.filter(
  (action) => PROPOSAL_CONTRACTS[action].execution === 'approval',
);

export const isApprovalOnlyAction = (action: string): boolean =>
  APPROVAL_ONLY_ACTIONS.some((known) => known === action);

/**
 * "Aprovar ou Ajustar" (M12; ADR-055 §2): os cartões de ENTREGA de agente que o dono aprova ou ajusta (nunca rejeita) — a página, a rodada de
 * criativos e o plano de anúncio. "Rejeitar" fica só para a escolha de produto (porta 1) e para dinheiro (ativar anúncio, orçamento). Nestes, o
 * cartão mostra Aprovar / Ajustar / Adiar, e "Ajustar" segue o caminho de "Reportar falha" (ADR-049): o agente refaz com a queixa do dono.
 */
export const ADJUST_DELIVERY_ACTIONS: readonly ProposalActionType[] = [
  'shopify.publish_page',
  'shopify.update_description',
  // ADR-059: o cartão do rascunho carrega a MESMA página (ela vai para a loja com o rascunho): é uma entrega, aprova ou ajusta.
  'shopify.create_draft_product',
  'creatives.approve_round',
  'ads.create_paused',
];

export const cardOffersAdjust = (action: string): boolean =>
  ADJUST_DELIVERY_ACTIONS.some((known) => known === action);

/** Valida alvo e payload contra o contrato do tipo. Lança `ZodError` se não bater. */
export function parseProposalParts<A extends ProposalActionType>(
  action: A,
  parts: { target: unknown; payload: unknown },
): {
  target: z.infer<(typeof PROPOSAL_CONTRACTS)[A]['target']>;
  payload: z.infer<(typeof PROPOSAL_CONTRACTS)[A]['payload']>;
} {
  const contract = PROPOSAL_CONTRACTS[action];
  return {
    target: (contract.target as z.ZodType).parse(parts.target),
    payload: (contract.payload as z.ZodType).parse(parts.payload),
  } as never;
}
