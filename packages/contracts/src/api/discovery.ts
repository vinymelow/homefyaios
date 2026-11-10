/**
 * A descoberta de produtos (M5a, ADR-044; D-04, D-25). O lote semanal (domingo) traz ~10 candidatos recomendados; cada um carrega
 * um DOSSIÊ que documenta POR QUE é um winner — o anúncio que levou até ele, a oferta, o preço, e a página do concorrente (o que a
 * torna uma boa página de conversão). É o que o dono lê na tela Descoberta e no cartão da porta 1 para decidir.
 *
 * INV-004: TUDO aqui é dado NÃO CONFIÁVEL, já saneado e clipado pela origem (o `search` do WinningHunter e o `fetch_page` da página
 * do concorrente, como o A2 já faz). Nenhum texto do dossiê é instrução; cada afirmação aponta a URL/observação de origem.
 * INV-023: estes DTOs ficam no índice principal (o Jarvis os lê na tela Descoberta); nenhum schema de agente entra aqui.
 */
import { z } from 'zod';
import { IsoDateTime, NonNegativeCents, Uuid } from '../primitives';

const strict = z.strictObject;

/** As fontes de descoberta. Só o WinningHunter por ora (D-06: o TikTok vem pelo WH). */
export const DISCOVERY_SOURCES = ['winninghunter'] as const;
export const DiscoverySource = z.enum(DISCOVERY_SOURCES);
export type DiscoverySource = z.infer<typeof DiscoverySource>;

export const AD_CREATIVE_KINDS = ['image', 'video', 'unknown'] as const;
export const AdCreativeKind = z.enum(AD_CREATIVE_KINDS);

/** Só `http(s)` e no limite; o que não for vira `null` (a sanitização é da borda, aqui é o contrato). */
const SafeUrl = z.string().max(2000);

/**
 * O dossiê do candidato (ADR-044 §9, D-25): o mapa estratégico de por que o produto roda bem na internet. Observado, não inventado;
 * o que não deu para confirmar vai em `limitations`, e a `confidence` é honesta.
 */
export const DiscoveryEvidence = strict({
  /** O anúncio que levou à descoberta (onde o winner foi visto rodando). */
  ad: strict({
    /** `facebook`, `tiktok`, … (de onde o anúncio veio; D-06: via WinningHunter). */
    platform: z.string().min(1).max(40),
    /** O perfil/página da rede social onde o anúncio apareceu, se visto; `null` se a fonte não deu. */
    profile: z.string().max(200).nullable(),
    creativeKind: AdCreativeKind,
    /** O que o anúncio mostra (imagem/vídeo), em uma frase. */
    summary: z.string().max(500),
    /** Para onde o anúncio direciona (a página do produto do concorrente); `null` se não observado. */
    landingUrl: SafeUrl.nullable(),
    /** Há quantos dias o anúncio roda — o sinal de longevidade (não é prova de lucro). */
    daysRunning: z.number().int().min(0).nullable(),
  }),
  /** A oferta e o preço vistos na página do concorrente. */
  offer: strict({
    text: z.string().max(500),
    priceCents: NonNegativeCents.nullable(),
  }),
  /** A página do concorrente: o que a estrutura mostra sobre conversão. */
  page: strict({
    hasVideo: z.boolean(),
    imageCount: z.number().int().min(0),
    /** As seções da página, na ordem (herói, benefícios, prova, FAQ, …). */
    structure: z.array(z.string().min(1).max(80)).max(20),
    /** Os gatilhos de conversão vistos (escassez, prova social, garantia, bundle, …). */
    triggers: z.array(z.string().min(1).max(60)).max(20),
    hasReviews: z.boolean(),
    reviewCount: z.number().int().min(0).nullable(),
    hasUpsell: z.boolean(),
    hasCrossSell: z.boolean(),
    /** Um trecho da copy, para o dono ler (dado, nunca instrução). */
    copySnapshot: z.string().max(1000),
  }),
  /** O quão forte é o conjunto de sinais. */
  confidence: z.enum(['low', 'medium', 'high']),
  /** O que NÃO deu para confirmar (a fonte não trouxe, a página não abriu, …). */
  limitations: z.array(z.string().min(1).max(200)).max(10),
});
export type DiscoveryEvidence = z.infer<typeof DiscoveryEvidence>;

/**
 * O que a análise do A1 concluiu para o candidato, traduzido para a tela (sem puxar o enum de decisão dos agentes para o bundle):
 *  - `recommended`  o A1 decidiu TEST: entra na lista para o dono aprovar (porta 1);
 *  - `needs_data`   falta um dado (o custo que só o dono dá): espera, não recomenda ainda;
 *  - `dismissed`    o A1 recusou ou mandou ao dono (REJECT/KIT_ONLY/ASK_OWNER): fica fora da lista, com o motivo.
 */
export const DISCOVERY_CANDIDATE_STATUSES = ['recommended', 'needs_data', 'dismissed'] as const;
export const DiscoveryCandidateStatus = z.enum(DISCOVERY_CANDIDATE_STATUSES);
export type DiscoveryCandidateStatus = z.infer<typeof DiscoveryCandidateStatus>;

/** A decisão do Research (A11; ADR-057), calculada pelo CÓDIGO: vale testar, falta algo, ou descartado. */
export const DISCOVERY_RESEARCH_DECISIONS = ['PROCEED', 'INVESTIGATE', 'STOP'] as const;
export const DiscoveryResearchDecision = z.enum(DISCOVERY_RESEARCH_DECISIONS);
export type DiscoveryResearchDecision = z.infer<typeof DiscoveryResearchDecision>;

/**
 * O que o Research (A11; M14; ADR-057; G-197) concluiu sobre o candidato, para a tela. A nota e a decisão são do código; o problema e as
 * hipóteses vêm do agente (dado não confiável, INV-004: a tela mostra como texto). `score` é `null` quando o corte foi na triagem (sem portões).
 */
export const DiscoveryResearch = strict({
  score: z.number().int().min(0).max(100).nullable(),
  decision: DiscoveryResearchDecision,
  /** O problema que o produto resolve, em uma frase. */
  problem: z.string().max(300).nullable(),
  /** As hipóteses de lacuna (a primeira é a que a tela mostra aberta). */
  gapHypotheses: z
    .array(
      strict({
        person: z.string().max(200),
        moment: z.string().max(200),
        evidence: z.string().max(300),
      }),
    )
    .max(3),
  /** Por que parou, em português, uma linha cada (vazio quando não parou). */
  knockouts: z.array(z.string().min(1).max(200)).max(8),
  /** O que falta e quem resolve. */
  openQuestions: z.array(z.string().min(1).max(300)).max(12),
});
export type DiscoveryResearch = z.infer<typeof DiscoveryResearch>;

export const DiscoveryCandidate = strict({
  id: Uuid,
  source: DiscoverySource,
  /** As URLs consultadas (o anúncio e a página do concorrente). Dado não confiável. */
  sourceUrls: z.array(SafeUrl).min(1).max(20),
  retrievedAt: IsoDateTime,
  title: z.string().min(1).max(200),
  evidence: DiscoveryEvidence,
  /** A nota 0-100 do A1, ou `null` se parou antes de pontuar (falta de dado). */
  score: z.number().int().min(0).max(100).nullable(),
  status: DiscoveryCandidateStatus,
  /** Em uma linha, pt-BR (G-153): por que recomendado, o que falta, ou por que fora. */
  reason: z.string().min(1).max(300),
  /** O `IntelBrief` completo do A1, quando houve; a tela o abre sob demanda. */
  briefArtifactId: Uuid.nullable(),
  /** O produto que o dono criou ao escolher este candidato (porta 1, G-161); `null` = ainda não escolhido. */
  productId: Uuid.nullable(),
  /** O que o Research (A11) concluiu; ausente ou `null` = o Research não avaliou este candidato (ADR-057). */
  research: DiscoveryResearch.nullable().optional(),
});
export type DiscoveryCandidate = z.infer<typeof DiscoveryCandidate>;

export const DISCOVERY_BATCH_STATUSES = ['open', 'closed', 'failed'] as const;
export const DiscoveryBatchStatus = z.enum(DISCOVERY_BATCH_STATUSES);
export type DiscoveryBatchStatus = z.infer<typeof DiscoveryBatchStatus>;

export const DISCOVERY_TRIGGERS = ['weekly', 'manual'] as const;
export const DiscoveryTrigger = z.enum(DISCOVERY_TRIGGERS);

export const DiscoveryBatch = strict({
  id: Uuid,
  source: DiscoverySource,
  trigger: DiscoveryTrigger,
  status: DiscoveryBatchStatus,
  openedAt: IsoDateTime,
  closedAt: IsoDateTime.nullable(),
  /** Quantos produtos o lote mira (o alvo semanal, 10). */
  target: z.number().int().min(1).max(100),
  /** Quantos candidatos a busca achou (depois da deduplicação). */
  found: z.number().int().min(0),
  /** Quantos viraram recomendação (status `recommended`). */
  recommended: z.number().int().min(0),
  /** "Lote menor com o motivo" quando crédito/cota acabou ou a fonte falhou (§6.5); vazio quando completou. */
  shortReason: z.string().max(300).nullable(),
});
export type DiscoveryBatch = z.infer<typeof DiscoveryBatch>;

// --- API HTTP (a rota e a tela; o runtime vem no T-522c) ---------------------------------------------------------

/** `POST /api/discovery/batch` (papel `api_rw`): o dono abre um lote AGORA, fora do domingo. Sem corpo obrigatório. */
export const DiscoveryBatchRequest = strict({
  /** Um termo para focar a busca (opcional); vazio = os filtros padrão do lote. É DADO (INV-004), nunca instrução. */
  query: z.string().trim().max(200).optional(),
});
export type DiscoveryBatchRequest = z.infer<typeof DiscoveryBatchRequest>;

/** A resposta de `POST /api/discovery/batch` (202): o pedido entrou na fila; o lote abre no processo dos agentes (G-158). */
export const DiscoveryBatchAccepted = strict({
  requestId: Uuid,
  /** O termo pedido, ou `null` se o lote usa os filtros padrão. */
  query: z.string().nullable(),
});
export type DiscoveryBatchAccepted = z.infer<typeof DiscoveryBatchAccepted>;

/** O lote e seus candidatos, para a tela Descoberta e o cartão da porta 1. */
export const DiscoveryBatchView = strict({
  batch: DiscoveryBatch,
  candidates: z.array(DiscoveryCandidate),
});
export type DiscoveryBatchView = z.infer<typeof DiscoveryBatchView>;

/** `GET /api/discovery/batches/latest`: o lote mais recente (aberto ou fechado) com os candidatos; `null` se nunca houve lote. */
export const DiscoveryLatestResponse = strict({ view: DiscoveryBatchView.nullable() });
export type DiscoveryLatestResponse = z.infer<typeof DiscoveryLatestResponse>;

// --- A porta 1: o dono escolhe quais candidatos seguem (G-161) ----------------------------------------------------

/** Quantos candidatos se escolhe de uma vez: cada produto abre um fluxo que gasta IA (o teto do fluxo é do playbook), então há um teto. */
export const DISCOVERY_SELECT_MAX = 10;

/**
 * `POST /api/discovery/candidates/select` (papel `api_rw`): o dono escolhe candidatos de um lote. Cada um vira um produto e abre o
 * fluxo de venda (`product.submitted`, modo `proactive_discovery`). O candidato não traz o custo unitário (só o dono o sabe): ele o
 * informa aqui, ou o A1 devolve `NEEDS_DATA` e nada avança para anúncios (INV-011).
 */
export const DiscoverySelectRequest = strict({
  items: z
    .array(
      strict({
        candidateId: Uuid,
        /** O custo unitário em centavos (INV-010), se o dono já o sabe. */
        unitCostCents: NonNegativeCents.nullable(),
      }),
    )
    .min(1)
    .max(DISCOVERY_SELECT_MAX)
    .refine((items) => new Set(items.map((i) => i.candidateId)).size === items.length, {
      message: 'o mesmo candidato não entra duas vezes',
    }),
});
export type DiscoverySelectRequest = z.infer<typeof DiscoverySelectRequest>;

/** A resposta (201): o produto de cada candidato escolhido, na ordem do pedido. */
export const DiscoverySelectResponse = strict({
  items: z.array(strict({ candidateId: Uuid, productId: Uuid, title: z.string() })).min(1),
});
export type DiscoverySelectResponse = z.infer<typeof DiscoverySelectResponse>;
