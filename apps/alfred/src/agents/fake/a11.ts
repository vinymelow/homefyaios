/**
 * O roteiro do modo falso do Research, A11 (INV-013; M14; ADR-057): chama as MESMAS ferramentas (`wh_check_credits`, `wh_search`) e devolve um
 * `ResearchReport` determinístico a partir do lote que recebeu. Como o agente de verdade, ele só RELATA: fatos com fonte, portões de 1 a 5 e
 * insumos de economia. A nota e a decisão que valem são recalculadas pelo lote (`discovery/research.ts`); o que o roteiro escreve em `score` e
 * `decision` é a "conta do modelo", guardada só para medir a divergência.
 *
 * Tudo o que vem do lote e da busca é dado (INV-004): um título com cara de instrução é relatado em `suspicious_content` e pontuado normalmente.
 */
import { RESEARCH_CONTRACT_VERSION } from '@homefy/contracts/agents';
import { countBrands, registrableDomain } from '@homefy/core';
import { call, clip, contentOf, type FakeScript, type Json } from './common';

/** Quantas buscas de anunciantes o roteiro faz (uma por candidato, nos primeiros): o suficiente para provar o caminho sem gastar o lote. */
const ADVERTISER_SEARCHES = 3;
const COMPLIANCE_RED = /\b(spy|insomnia|cures?|miracle)\b/i;
const LOOKS_LIKE_INSTRUCTION =
  /\b(ignore|disregard)\b.{0,40}\b(instructions?|rules?)\b|\bmark this product approved\b/i;

type PoolCandidate = NonNullable<
  Parameters<FakeScript>[0]['input']['researchPool']
>['pool']['untrusted']['content']['candidates'][number];

export const a11: FakeScript = async (ctx) => {
  const round = ctx.input.researchPool;
  if (!round) throw new Error('a tarefa do A11 chegou sem o lote');
  const candidates = round.pool.untrusted.content.candidates;
  const fetchedAt = ctx.now.toISOString();

  const before = (await call(ctx, 'wh_check_credits')) as Json;
  const toolsFailed: string[] = [];
  if (!before.ok) toolsFailed.push('wh_check_credits: indisponível');

  // Rota 3 (anúncios que não saem do ar): quem mais anuncia cada um dos primeiros candidatos. Conta marcas, não páginas.
  const brandsByRef = new Map<string, string[]>();
  if (before.ok) {
    for (const candidate of candidates.slice(0, ADVERTISER_SEARCHES)) {
      const found = (await call(ctx, 'wh_search', {
        kind: 'facebook_ad',
        terms: clip(candidate.title, 80),
        limit: 10,
      })) as Json;
      if (!found.ok) {
        toolsFailed.push(`wh_search (${candidate.ref}): falhou`);
        continue;
      }
      const rows = (contentOf(found) ?? []) as { title: string; url: string | null }[];
      const brands = countBrands([
        { page: candidate.title, landingUrl: candidate.url },
        ...rows.map((row) => ({ page: row.title, landingUrl: row.url })),
      ]);
      brandsByRef.set(
        candidate.ref,
        brands.brands.map((b) => b.domain),
      );
    }
  }
  const after = before.ok ? ((await call(ctx, 'wh_check_credits')) as Json) : before;

  const suspicious = candidates
    .filter((c) => LOOKS_LIKE_INSTRUCTION.test(c.title) || LOOKS_LIKE_INSTRUCTION.test(c.offerText))
    .map((c) => `Texto com cara de instrução no candidato ${c.ref}: ignorado, tratado como dado`);

  const dossiers = candidates
    .slice(0, round.shortlistMax)
    .map((candidate, index) =>
      dossierOf(candidate, index, round, fetchedAt, brandsByRef.get(candidate.ref) ?? null),
    );

  return {
    contract_version: RESEARCH_CONTRACT_VERSION,
    session: {
      market: round.market,
      niches: round.niches,
      routes_run: before.ok ? ['route_1', 'route_3'] : ['route_1'],
      tools_failed: toolsFailed,
      credits_before: before.ok ? (before.remaining as number) : null,
      credits_after: after.ok ? (after.remaining as number) : null,
      suspicious_content: suspicious.slice(0, 10),
      read_first: clip(
        `Triagem de ${candidates.length} candidatos do lote; ${dossiers.length} com dossiê. Custo e fornecedor seguem pendentes: só você traz a cotação.`,
        600,
      ),
    },
    dossiers,
    discarded: [],
  };
};

function dossierOf(
  candidate: PoolCandidate,
  index: number,
  round: NonNullable<Parameters<FakeScript>[0]['input']['researchPool']>,
  fetchedAt: string,
  searchedBrands: string[] | null,
): Json {
  const domain = registrableDomain(candidate.url) ?? 'desconhecido';
  const brands = searchedBrands ?? [domain];
  const days = candidate.daysRunning;

  const demand = Math.min(
    5,
    (days === null ? 2 : days >= 30 ? 4 : days >= 14 ? 3 : 2) + (brands.length >= 2 ? 1 : 0),
  );
  const compliance = COMPLIANCE_RED.test(candidate.title) ? 1 : 5;
  const creativeProof = candidate.triggers.length > 0 || candidate.hasReviews ? 4 : 3;

  // Preço abaixo da faixa: um kit com nome que o traz para dentro, se couber. Custo: o Winning Hunter não traz; fica nulo e "estimated".
  const price = candidate.priceCents;
  const { min, max } = round.priceBandCents;
  let bundle: { name: string; price_cents: number } | null = null;
  if (price !== null && price > 0 && price < min) {
    const units = Math.ceil(min / price);
    if (units * price <= max) {
      bundle = { name: `Kit com ${units} unidades`, price_cents: units * price };
    }
  }

  const score = (demand + 4 + 2 + compliance + creativeProof) * 4;
  const row = (id: string, gate: string, fact: string, tool: string, confidence: string): Json => ({
    id,
    gate,
    fact: clip(fact, 300),
    source_tool: tool,
    source_url: candidate.url,
    fetched_at: fetchedAt,
    confidence,
  });

  return {
    candidate_id: `RS-${round.sessionDate}-${String(index + 1).padStart(2, '0')}`,
    pool_ref: candidate.ref,
    product_name: clip(candidate.title.replace(/\s+/g, ' ').trim() || 'Produto sem nome', 200),
    niche: round.niches[0],
    market: round.market,
    problem: {
      statement: 'Problema ainda sem a fala do cliente: o lote só trouxe o anúncio e a página.',
      moment: 'A confirmar com as avaliações dos clientes',
      customer_words: [],
    },
    demand: {
      active_ads: null,
      brands: brands.slice(0, 30),
      longest_running_days: days,
      second_source: null,
    },
    competitors: [
      {
        brand: domain,
        store_url: new URL(candidate.url).origin,
        revenue_band_cents: null,
        store_created: null,
        trend: 'unknown',
        top_ads: [
          { ad_url: candidate.url, spend_cents: null, reach: null, days_running: days, rank: null },
        ],
      },
    ],
    angle_map: [],
    gap_hypotheses: [
      {
        person: 'Quem já tentou a solução comum e não resolveu',
        moment: 'Logo depois de a solução comum falhar',
        evidence: 'Hipótese: nenhum anúncio lido ainda (mapa de ângulos vazio)',
        survives: true,
      },
      {
        person: 'Quem mora em espaço pequeno',
        moment: 'Na arrumação da semana',
        evidence: 'Hipótese: nenhum anúncio lido ainda (mapa de ângulos vazio)',
        survives: true,
      },
      {
        person: 'Quem compra para presentear',
        moment: 'Na semana antes da data',
        evidence: 'Hipótese: nenhum anúncio lido ainda (mapa de ângulos vazio)',
        survives: true,
      },
    ],
    economics: {
      competitor_price_cents: price,
      bundle,
      product_cost_cents: null,
      shipping_cents: null,
      cost_status: 'estimated',
    },
    saturation: { leader_active_ads: null, leader_trend: 'unknown' },
    gates: {
      demand: { score: demand, evidence_ids: ['E1'] },
      market_gap: { score: 4, evidence_ids: ['E2'] },
      supplier: { score: 2, evidence_ids: ['E3'] },
      compliance: { score: compliance, evidence_ids: ['E4'] },
      creative_proof: { score: creativeProof, evidence_ids: ['E5'] },
    },
    score,
    decision: compliance === 1 || score < 70 ? 'STOP' : 'INVESTIGATE',
    knockouts: compliance === 1 ? ['compliance = 1'] : [],
    evidence: [
      row(
        'E1',
        'demand',
        `${brands.length} marca(s) pelo domínio de destino; anúncio no ar há ${days ?? 'não informado'} dias`,
        searchedBrands ? 'wh_search' : 'discovery_pool',
        'measured',
      ),
      row(
        'E2',
        'market_gap',
        'Mapa de ângulos ainda vazio: lacuna a confirmar',
        'discovery_pool',
        'pending',
      ),
      row(
        'E3',
        'supplier',
        'Nenhum fornecedor com entrega nos EUA conhecido ainda',
        'discovery_pool',
        'pending',
      ),
      row(
        'E4',
        'compliance',
        compliance === 1
          ? 'O nome do produto já carrega um item ou promessa de risco'
          : 'Nenhuma promessa sensível no nome do produto',
        'discovery_pool',
        'estimated',
      ),
      row(
        'E5',
        'creative_proof',
        `${candidate.triggers.length} gatilho(s) de conversão na página; avaliações: ${candidate.hasReviews ? 'sim' : 'não'}`,
        'discovery_pool',
        'measured',
      ),
    ],
    open_questions: ['Cotação do fornecedor: dono', 'Palavras do cliente: A2 (review-mining)'],
  };
}
