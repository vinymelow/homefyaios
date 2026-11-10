/**
 * `ResearchReport` e `ResearchDossier`: a saída do A11, Research (`.claude/agents/a11-research.md`; M14; ADR-057; RECONCILIATION G-197).
 *
 * Versão 1.0.0. Adaptado do `dossier.schema.json` do pacote do dono (06/11/2026) às regras da casa:
 *  - dinheiro em centavos inteiros de USD (INV-010): `*_cents`; nenhum decimal;
 *  - toda linha de evidência tem `source_tool`, `source_url`, `fetched_at` e `confidence` (measured | estimated | pending);
 *  - exatamente 3 hipóteses de lacuna (pessoa, momento, evidência); frases de cliente com menos de 15 palavras e a URL de origem;
 *  - o modelo NÃO decide: `score`, `decision` e `knockouts` são a conta DELE, guardada só para comparar. A nota, os eliminatórios, a saturação,
 *    a economia e a decisão que valem são calculados pelo código (`@homefy/core`, `decideResearch`). Se divergirem, o código vence.
 *
 * Tudo o que veio do Winning Hunter ou de uma página é DADO não confiável (INV-004): nomes, frases e URLs são texto, nunca instrução.
 * Os campos que o dono lê (problema, hipóteses, perguntas em aberto, "leia primeiro") são escritos em português do Brasil.
 */
import { z } from 'zod';
import { IsoDateTime, NonNegativeCents } from '../primitives';

const strict = z.strictObject;

export const RESEARCH_CONTRACT_VERSION = '1.0.0' as const;

export const RESEARCH_GATES = [
  'demand',
  'market_gap',
  'supplier',
  'compliance',
  'creative_proof',
] as const;
export const ResearchGate = z.enum(RESEARCH_GATES);
export type ResearchGate = z.infer<typeof ResearchGate>;

export const RESEARCH_DECISIONS = ['PROCEED', 'INVESTIGATE', 'STOP'] as const;
export const ResearchDecision = z.enum(RESEARCH_DECISIONS);
export type ResearchDecision = z.infer<typeof ResearchDecision>;

export const RESEARCH_CONFIDENCES = ['measured', 'estimated', 'pending'] as const;

/** As cinco regras da triagem rápida (skill `wh-product-hunting`): um corte da triagem cita UMA delas. */
export const RESEARCH_TRIAGE_RULES = [
  'price_outside_band',
  'no_concrete_problem',
  'off_niche_or_in_catalog',
  'compliance_red_flag',
  'single_advertiser',
] as const;
export const ResearchTriageRule = z.enum(RESEARCH_TRIAGE_RULES);
export type ResearchTriageRule = z.infer<typeof ResearchTriageRule>;

/** Só `http(s)`: `javascript:`, `data:` e afins nunca entram como fonte. */
const SourceUrl = z
  .string()
  .min(8)
  .max(2000)
  .regex(/^https?:\/\/[^\s]+$/i, 'a fonte precisa ser uma URL http(s)');

/** A referência do candidato no lote que o runtime entregou (`C01`…); `null` no modo manual, em que não há lote. */
export const ResearchPoolRef = z.string().regex(/^C\d{2}$/, 'referência do lote: C01 a C99');
const EvidenceId = z.string().regex(/^E\d{1,3}$/, 'id de evidência: E1 a E999');

const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

export const ResearchEvidenceRow = strict({
  id: EvidenceId,
  gate: ResearchGate,
  /** Uma frase com o número, nas palavras do agente (nunca o texto do anúncio). */
  fact: z.string().min(3).max(300),
  /** A ferramenta que trouxe o fato (`wh_search`, `fetch_page`…). */
  source_tool: z.string().min(1).max(60),
  source_url: SourceUrl,
  fetched_at: IsoDateTime,
  confidence: z.enum(RESEARCH_CONFIDENCES),
});
export type ResearchEvidenceRow = z.infer<typeof ResearchEvidenceRow>;

/** Um portão: a nota de 1 a 5 e as linhas de evidência que a sustentam. Sem linha do próprio portão, o código conta 1. */
export const ResearchGateScore = strict({
  score: z.number().int().min(1).max(5),
  evidence_ids: z.array(EvidenceId).max(20),
});

export const ResearchCustomerPhrase = strict({
  phrase: z
    .string()
    .min(1)
    .max(160)
    .refine((text) => wordCount(text) < 15, 'frase de cliente: menos de 15 palavras'),
  source_url: SourceUrl,
});

export const ResearchGapHypothesis = strict({
  /** UMA pessoa específica, nunca "todo mundo". */
  person: z.string().min(3).max(200),
  /** UM momento específico. */
  moment: z.string().min(3).max(200),
  /** Por que é uma lacuna, como contagem do mapa de ângulos ("0 de 9 anúncios falam com…"). */
  evidence: z.string().min(3).max(300),
  /** A hipótese sobreviveu ao mapa de ângulos? Nenhuma viva + líder grande em queda = saturação (quem decide é o código). */
  survives: z.boolean(),
});
export type ResearchGapHypothesis = z.infer<typeof ResearchGapHypothesis>;

export const ResearchEconomics = strict({
  /** O preço de venda dominante dos concorrentes, em centavos; `null` = não observado. */
  competitor_price_cents: NonNegativeCents.nullable(),
  /** O kit que traz o preço para dentro da faixa: tem de ter NOME. `null` = nenhum. */
  bundle: strict({
    name: z.string().min(3).max(120),
    price_cents: NonNegativeCents,
  }).nullable(),
  /** O custo do que se vende (o kit, quando há um), em centavos; `null` = desconhecido (o Winning Hunter não traz custo). */
  product_cost_cents: NonNegativeCents.nullable(),
  shipping_cents: NonNegativeCents.nullable(),
  /** `quoted` só com cotação do fornecedor trazida pelo dono; senão `estimated`. */
  cost_status: z.enum(['estimated', 'quoted']),
});

export const ResearchSaturation = strict({
  /** Anúncios ativos do líder; `null` = a fonte não deu. */
  leader_active_ads: z.number().int().min(0).nullable(),
  leader_trend: z.enum(['rising', 'stable', 'declining', 'unknown']),
});

export const ResearchDossier = strict({
  candidate_id: z.string().regex(/^RS-\d{4}-\d{2}-\d{2}-\d{2}$/, 'candidato: RS-AAAA-MM-DD-NN'),
  pool_ref: ResearchPoolRef.nullable(),
  /** Nome descritivo e simples do produto (sem marca de terceiros). */
  product_name: z.string().min(3).max(200),
  /** Um dos nichos de `knowledge/ops/research.yaml` (o código confere). */
  niche: z.string().min(1).max(40),
  market: z.string().regex(/^[A-Z]{2}$/),
  problem: strict({
    /** O problema em uma frase, em português (o dono lê). */
    statement: z.string().min(3).max(300),
    moment: z.string().min(3).max(200),
    /** Vazio quando a fonte não trouxe a fala do cliente (fica a pergunta em aberto para o A2). */
    customer_words: z.array(ResearchCustomerPhrase).max(10),
  }),
  demand: strict({
    active_ads: z.number().int().min(0).nullable(),
    /** Marcas, não páginas: agrupadas pelo domínio da página de destino. */
    brands: z.array(z.string().min(1).max(120)).max(30),
    longest_running_days: z.number().int().min(0).nullable(),
    /** Uma prova de demanda fora da Meta; `null` = não encontrada. */
    second_source: strict({
      tool: z.string().min(1).max(60),
      fact: z.string().min(3).max(300),
      source_url: SourceUrl,
    }).nullable(),
  }),
  competitors: z
    .array(
      strict({
        brand: z.string().min(1).max(120),
        store_url: SourceUrl,
        /** A faixa de receita estimada, em centavos por mês; `null` = a fonte não deu. */
        revenue_band_cents: strict({ min: NonNegativeCents, max: NonNegativeCents }).nullable(),
        store_created: z.iso.date().nullable(),
        trend: z.enum(['rising', 'stable', 'declining', 'unknown']),
        top_ads: z
          .array(
            strict({
              ad_url: SourceUrl,
              spend_cents: NonNegativeCents.nullable(),
              reach: z.number().int().min(0).nullable(),
              days_running: z.number().int().min(0).nullable(),
              rank: z.string().max(60).nullable(),
            }),
          )
          .max(3),
      }),
    )
    .min(1)
    .max(8),
  /** O mapa de ângulos: descrito nas palavras do agente, nunca cópia do anúncio. O pacote pede 5 ou mais; a fonte pode trazer menos. */
  angle_map: z
    .array(
      strict({
        ad_url: SourceUrl,
        audience: z.string().min(1).max(200),
        moment: z.string().min(1).max(200),
        promise: z.string().min(1).max(200),
        proof: z.string().min(1).max(200),
        objection: z.string().min(1).max(200),
      }),
    )
    .max(10),
  gap_hypotheses: z.array(ResearchGapHypothesis).length(3),
  economics: ResearchEconomics,
  saturation: ResearchSaturation,
  gates: strict({
    demand: ResearchGateScore,
    market_gap: ResearchGateScore,
    supplier: ResearchGateScore,
    compliance: ResearchGateScore,
    creative_proof: ResearchGateScore,
  }),
  /** A conta do MODELO (soma × 4). Só para comparar: a nota que vale é a do código. */
  score: z.number().int().min(0).max(100),
  /** A decisão do MODELO. Só para comparar: a decisão que vale é a do código. */
  decision: ResearchDecision,
  knockouts: z.array(z.string().min(1).max(120)).max(8),
  evidence: z.array(ResearchEvidenceRow).min(1).max(60),
  /** O que só outra pessoa resolve, em português ("cotação do fornecedor: dono"). */
  open_questions: z.array(z.string().min(3).max(300)).max(12),
});
export type ResearchDossier = z.infer<typeof ResearchDossier>;

export const ResearchDiscard = strict({
  pool_ref: ResearchPoolRef.nullable(),
  product_name: z.string().min(1).max(200),
  /** A regra da triagem que cortou. */
  rule: ResearchTriageRule,
  /** Uma linha, em português. */
  reason: z.string().min(3).max(200),
});
export type ResearchDiscard = z.infer<typeof ResearchDiscard>;

export const ResearchReport = strict({
  contract_version: z.literal(RESEARCH_CONTRACT_VERSION),
  /** O "Leia primeiro" da sessão. */
  session: strict({
    market: z.string().regex(/^[A-Z]{2}$/),
    niches: z.array(z.string().min(1).max(40)).min(1).max(8),
    /** As rotas de caça que rodaram (pelo número da skill, `route_1`…`route_8`). */
    routes_run: z.array(z.string().regex(/^route_[1-8]$/)).max(8),
    tools_failed: z.array(z.string().min(1).max(200)).max(10),
    credits_before: z.number().int().min(0).nullable(),
    credits_after: z.number().int().min(0).nullable(),
    /** Tentativas de instrução achadas no conteúdo das ferramentas: descritas, nunca obedecidas (INV-004). */
    suspicious_content: z.array(z.string().min(1).max(200)).max(10),
    /** O resumo para o dono, em português, curto. */
    read_first: z.string().min(1).max(600),
  }),
  /** Um dossiê por candidato da lista curta. */
  dossiers: z.array(ResearchDossier).max(15),
  /** Os cortes da triagem, uma linha cada. */
  discarded: z.array(ResearchDiscard).max(60),
});
export type ResearchReport = z.infer<typeof ResearchReport>;

/**
 * O que o contrato não diz em forma, mas o relatório precisa respeitar: ids de evidência únicos por dossiê, cada portão apontando só
 * evidência que existe, e nenhum candidato repetido. (O pacote do dono: "todo fato tem fonte" já é forma: `source_url` e `fetched_at`.)
 */
export function researchReportProblems(report: ResearchReport): string[] {
  const problems: string[] = [];
  const candidateIds = new Set<string>();
  const poolRefs = new Set<string>();
  const seeRef = (ref: string | null, where: string): void => {
    if (ref === null) return;
    if (poolRefs.has(ref)) problems.push(`${where}: a referência ${ref} aparece duas vezes`);
    poolRefs.add(ref);
  };
  report.dossiers.forEach((dossier, index) => {
    const where = `dossiers[${index}]`;
    if (candidateIds.has(dossier.candidate_id)) {
      problems.push(`${where}: o candidato ${dossier.candidate_id} aparece duas vezes`);
    }
    candidateIds.add(dossier.candidate_id);
    seeRef(dossier.pool_ref, where);
    const ids = new Set<string>();
    for (const row of dossier.evidence) {
      if (ids.has(row.id)) problems.push(`${where}: a evidência ${row.id} aparece duas vezes`);
      ids.add(row.id);
    }
    for (const gate of RESEARCH_GATES) {
      for (const id of dossier.gates[gate].evidence_ids) {
        if (!ids.has(id))
          problems.push(`${where}: o portão ${gate} cita a evidência ${id}, que não existe`);
      }
    }
    const band = dossier.competitors.find(
      (c) => c.revenue_band_cents && c.revenue_band_cents.min > c.revenue_band_cents.max,
    );
    if (band)
      problems.push(`${where}: a faixa de receita de ${band.brand} tem mínimo maior que o máximo`);
  });
  report.discarded.forEach((cut, index) => seeRef(cut.pool_ref, `discarded[${index}]`));
  return problems;
}
