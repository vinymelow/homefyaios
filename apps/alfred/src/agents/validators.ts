/**
 * Validações de DOMÍNIO da saída de cada agente, depois do esquema (INV-005): o JSON bate com o contrato, mas faz sentido? A
 * nota soma o que diz somar? A decisão segue os limites do `product-scoring`? O concorrente citado foi mesmo lido? Cada
 * problema vira texto em português que o orquestrador anexa ao prompt da nova tentativa (§7.4), então diz o que corrigir.
 * Funções puras: nada de banco, rede ou relógio.
 */
import type { EvidencePack, IntelBrief } from '@homefy/contracts/agents';

/** O limite de pontos do rubrica de 100 pontos (skill product-scoring). */
export const RUBRIC_MAX_POINTS = 100;
export const TEST_MIN_TOTAL = 70;
export const REJECT_BELOW_TOTAL = 55;
/** Abaixo deste piso de preço (US$ 15, em centavos) o produto só vende em kit (skill landed-cost). */
export const KIT_ONLY_BELOW_CENTS = 1_500;

const sumOf = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** A URL sem âncora, sem barra final e com o endereço em minúsculas: a mesma página tem uma chave só. */
export function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}${url.search}`;
  } catch {
    return raw.trim();
  }
}

export function intelBriefProblems(brief: IntelBrief): string[] {
  const problems: string[] = [];
  const criteria = Object.entries(brief.score);
  const points = sumOf(criteria.map(([, c]) => c.points));
  const max = sumOf(criteria.map(([, c]) => c.max));

  for (const [name, c] of criteria) {
    if (c.points > c.max)
      problems.push(`critério "${name}": ${c.points} pontos passam do máximo ${c.max}`);
  }
  if (criteria.length === 0) {
    if (brief.total !== 0)
      problems.push(`sem critérios na nota, o total deve ser 0 (veio ${brief.total})`);
    if (brief.decision === 'TEST' || brief.decision === 'KIT_ONLY') {
      problems.push(
        `a decisão ${brief.decision} exige a nota por critério; sem ela, só ASK_OWNER ou REJECT`,
      );
    }
  } else {
    if (max !== RUBRIC_MAX_POINTS)
      problems.push(
        `os máximos dos critérios somam ${max}; a régua tem ${RUBRIC_MAX_POINTS} pontos`,
      );
    if (points !== brief.total)
      problems.push(`o total (${brief.total}) não bate com a soma dos critérios (${points})`);
  }

  const { landed_cost_cents: landed, price_floor_cents: floor } = brief;
  if ((landed === null) !== (floor === null)) {
    problems.push(
      'custo total (landed) e piso de preço andam juntos: ambos nulos ou ambos preenchidos',
    );
  }
  if (landed !== null && floor !== null) {
    // Piso = 3 × custo total, arredondado para cima até o final de preço da loja (.90 ou .99): no máximo um dólar a mais.
    if (floor < landed * 3 || floor > landed * 3 + 99) {
      problems.push(
        `o piso de preço (${floor}) deve ser 3 × o custo total (${landed * 3}), arredondado para cima até US$ 1`,
      );
    }
    if (floor < KIT_ONLY_BELOW_CENTS && !brief.kit_only) {
      problems.push(`piso de preço abaixo de US$ 15 (${floor} centavos) exige kit_only = true`);
    }
  }

  const red = brief.compliance_flags.some((f) => f.severity === 'red');
  switch (brief.decision) {
    case 'TEST':
      if (landed === null) problems.push('TEST exige o custo total: sem ele a decisão é ASK_OWNER');
      if (brief.kit_only) problems.push('TEST não vale para produto kit_only');
      if (red) problems.push('TEST não vale com bandeira vermelha de conformidade');
      if (criteria.length > 0 && brief.total < TEST_MIN_TOTAL)
        problems.push(`TEST exige nota de ${TEST_MIN_TOTAL} ou mais (veio ${brief.total})`);
      break;
    case 'KIT_ONLY':
      if (landed === null) problems.push('KIT_ONLY exige o custo total');
      if (red) problems.push('KIT_ONLY não vale com bandeira vermelha de conformidade');
      break;
    case 'ASK_OWNER':
    case 'REJECT':
      break;
  }
  if (landed === null && brief.open_questions.length === 0) {
    problems.push('sem custo total é preciso perguntar ao dono: preencha open_questions');
  }
  return problems;
}

export interface EvidenceCheckContext {
  /** As URLs de página de concorrente que a tarefa (e as anteriores do produto) de fato leram. */
  fetchedUrls: ReadonlySet<string>;
  /** `apify_run` devolveu dados nesta tarefa. */
  apifyOk: boolean;
}

export function evidencePackProblems(pack: EvidencePack, context: EvidenceCheckContext): string[] {
  const problems: string[] = [];
  for (const competitor of pack.competitors) {
    if (!context.fetchedUrls.has(normalizeUrl(competitor.url))) {
      problems.push(
        `o concorrente ${competitor.url} não foi lido nesta tarefa: leia a página com fetch_page ou tire-o da lista`,
      );
    }
  }
  if (pack.ads.length > 0 && !context.apifyOk) {
    problems.push(
      'há anúncios no pacote, mas nenhuma execução do Apify trouxe dados: remova-os (não preencha de memória)',
    );
  }
  const band = pack.price_band;
  if (band && !(band.low_cents <= band.median_cents && band.median_cents <= band.high_cents)) {
    problems.push('price_band: o mínimo, a mediana e o máximo precisam estar em ordem');
  }
  return problems;
}

/** Texto único para o `retryNote` e para a coluna `agent_tasks.error`. */
export function joinProblems(problems: readonly string[], max = 1_800): string {
  const text = problems.map((p, i) => `${i + 1}. ${p}`).join(' ');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
