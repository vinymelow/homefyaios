/**
 * Validações de DOMÍNIO da saída de cada agente, depois do esquema (INV-005): o JSON bate com o contrato, mas faz sentido? A
 * nota soma o que diz somar? A decisão segue os limites do `product-scoring`? O concorrente citado foi mesmo lido? Cada
 * problema vira texto em português que o orquestrador anexa ao prompt da nova tentativa (§7.4), então diz o que corrigir.
 * Funções puras: nada de banco, rede ou relógio.
 */
import {
  MAX_ITERATION_DIMENSIONS_CHANGED,
  MIN_DIMENSIONS_CHANGED,
  SUPPORTING_FACT_CLASSES,
  dimensionsDiffering,
  type CopyDoc,
  type CreativeBrief,
  type EvidencePack,
  type FactClass,
  type IntelBrief,
  type VisualItem,
} from '@homefy/contracts/agents';
import { PROMISE_LIMITS, sentenceCount, wordCount } from '@homefy/html';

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
    case 'NEEDS_DATA':
      // D-07: o produto não é recusado, só espera um dado. O que falta tem de estar listado.
      if (brief.missing_data.length === 0)
        problems.push(
          'NEEDS_DATA exige pelo menos um item em missing_data (o que falta para decidir)',
        );
      break;
    case 'ASK_OWNER':
    case 'REJECT':
      break;
  }
  // D-07: um dado que só o dono dá (OWNER_DECISION_REQUIRED) obriga a decisão a ser NEEDS_DATA.
  if (
    brief.missing_data.some((m) => m.who === 'owner_decision_required') &&
    brief.decision !== 'NEEDS_DATA'
  ) {
    problems.push('um dado owner_decision_required obriga a decisão a ser NEEDS_DATA');
  }
  if (landed === null && brief.open_questions.length === 0 && brief.missing_data.length === 0) {
    problems.push(
      'sem custo total é preciso perguntar ao dono: preencha open_questions ou missing_data',
    );
  }
  return problems;
}

/** A fase do A2 que a tarefa rodou (D-20): quem lista, ou quem extrai só os concorrentes que o dono marcou. */
export type EvidencePhaseContext =
  { mode: 'list' } | { mode: 'extract'; approvedUrls: readonly string[] };

export interface EvidenceCheckContext {
  /** Ausente = o pacote antigo de uma fase só (os testes de unidade); presente nas tarefas do playbook. */
  phase?: EvidencePhaseContext;
  /** As URLs de página de concorrente que a tarefa (e as anteriores do produto) de fato leram. */
  fetchedUrls: ReadonlySet<string>;
  /** `apify_run` devolveu dados nesta tarefa. */
  apifyOk: boolean;
}

export function evidencePackProblems(pack: EvidencePack, context: EvidenceCheckContext): string[] {
  const problems: string[] = [];
  const phase = context.phase;
  if (phase?.mode === 'list') {
    if (pack.phase !== 'candidates') {
      problems.push('nesta fase você só lista quem anuncia: devolva phase "candidates"');
    }
    if (pack.competitors.length > 0) {
      problems.push(
        'nesta fase nenhuma página foi lida: competitors tem de ficar vazio (use candidates)',
      );
    }
    if (pack.candidates.length === 0) {
      problems.push(
        'liste ao menos um concorrente em candidates (ou diga na summary por que não achou nenhum)',
      );
    }
  } else if (phase?.mode === 'extract') {
    if (pack.phase !== 'extracted') {
      problems.push(
        'nesta fase você extrai só os concorrentes aprovados: devolva phase "extracted"',
      );
    }
    if (pack.candidates.length > 0) problems.push('na extração candidates fica vazio');
    const approved = new Set(phase.approvedUrls.map(normalizeUrl));
    for (const competitor of pack.competitors) {
      if (!approved.has(normalizeUrl(competitor.url))) {
        problems.push(
          `o concorrente ${competitor.url} não foi marcado pelo dono: tire-o (só os aprovados entram)`,
        );
      }
    }
  }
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

export interface BriefProviderLimit {
  id: string;
  /** As durações que a API do provedor aceita (G-118). */
  allowedSeconds: readonly number[];
}

export interface BriefExistingConcept {
  conceptId: string;
  angle: string;
  format: string;
  persona: string;
  setting: string;
  proofType: string;
  /** A ideia chegou a ser produzida e julgada: repeti-la é repetir (vídeo que só falhou por motivo técnico não conta). */
  made: boolean;
}

export interface CreativeBriefContext {
  /** O nome da rodada que o pedido fixou: o brief devolve o mesmo. */
  sprintId: string;
  /** Quantos conceitos o pedido manda planejar (`creatives.yaml`, G-101). */
  roundConcepts: number;
  /** Os provedores do pedido: o vídeo só vale com uma duração que TODOS aceitam (G-112). */
  providers: readonly BriefProviderLimit[];
  /** Todos os fatos do produto, com os substituídos. */
  facts: readonly { id: string; class: FactClass; supersededBy: string | null }[];
  /** Os conceitos que o produto já tem, de qualquer rodada (G-123). */
  existing: readonly BriefExistingConcept[];
}

const asDimensions = (e: BriefExistingConcept) => ({
  angle: e.angle,
  format: e.format,
  persona: e.persona,
  setting: e.setting,
  proof_type: e.proofType,
});

/**
 * O que se confere no brief do A6 olhando para FORA dele (o contrato já conferiu o que se vê só nele: `briefProblems`): o nome da
 * rodada e o número de conceitos pedidos, a duração de cada vídeo contra o que o provedor aceita, o id de cada conceito não ter sido
 * usado pelo produto, a distância contra o que o produto já fez e cada fato citado existir, estar ativo e poder sustentar texto de
 * venda (INV-020). O que o brief afirma sobre oferta, marcas e quem fala é do Auditor (`audit/brief.ts`).
 */
export function creativeBriefProblems(
  brief: CreativeBrief,
  context: CreativeBriefContext,
): string[] {
  const problems: string[] = [];
  if (brief.sprint_id !== context.sprintId) {
    problems.push(`sprint_id deve ser "${context.sprintId}" (veio "${brief.sprint_id}")`);
  }
  if (brief.concepts.length !== context.roundConcepts) {
    problems.push(
      `a rodada pede ${context.roundConcepts} conceitos e o brief traz ${brief.concepts.length}`,
    );
  }
  const facts = new Map(context.facts.map((f) => [f.id, f]));
  const taken = new Set(context.existing.map((e) => e.conceptId));
  const made = context.existing.filter((e) => e.made);
  const inBrief = new Map(brief.concepts.map((c) => [c.concept_id, c]));

  for (const concept of brief.concepts) {
    const who = concept.concept_id;
    if (taken.has(who)) {
      problems.push(
        `o id ${who} já foi usado por este produto: use um id livre (get_concept_history, freeConceptIds)`,
      );
    }
    for (const provider of context.providers) {
      if (!provider.allowedSeconds.includes(concept.video_brief.length_s)) {
        problems.push(
          `${who}: o vídeo pede ${concept.video_brief.length_s} s, mas ${provider.id} só aceita ${provider.allowedSeconds.join(', ')} s (creativeRound.providers)`,
        );
      }
    }
    for (const beat of concept.beats) {
      for (const id of new Set(beat.fact_ids)) {
        const fact = facts.get(id);
        if (!fact) {
          problems.push(`${who}: o fato ${id} não existe neste produto (use só ids de list_facts)`);
        } else if (fact.supersededBy !== null) {
          problems.push(`${who}: o fato ${id} foi substituído por outro mais novo (list_facts)`);
        } else if (!SUPPORTING_FACT_CLASSES.includes(fact.class)) {
          problems.push(
            `${who}: o fato ${id} é ${fact.class}; só FACT e INFERENCE sustentam texto de venda`,
          );
        }
      }
    }

    if (concept.type === 'new') {
      for (const other of made) {
        const changed = dimensionsDiffering(concept, asDimensions(other));
        if (changed.length < MIN_DIMENSIONS_CHANGED) {
          problems.push(
            `${who} muda só ${changed.length} das cinco dimensões em relação a ${other.conceptId}, que este produto já fez (um conceito novo muda ao menos ${MIN_DIMENSIONS_CHANGED})`,
          );
        }
      }
    } else if (concept.parent_concept_id !== null && !inBrief.has(concept.parent_concept_id)) {
      // O pai de uma iteração fora do brief é um conceito de uma rodada anterior: tem que existir, e a iteração muda uma só.
      const parent = context.existing.find((e) => e.conceptId === concept.parent_concept_id);
      if (!parent) {
        problems.push(
          `${who}: o conceito pai ${concept.parent_concept_id} não existe neste produto nem neste brief`,
        );
      } else {
        const changed = dimensionsDiffering(concept, asDimensions(parent));
        if (changed.length > MAX_ITERATION_DIMENSIONS_CHANGED) {
          problems.push(
            `a iteração ${who} muda ${changed.length} dimensões do pai ${parent.conceptId} (uma iteração muda o gancho ou uma dimensão)`,
          );
        }
      }
    }
  }
  return problems;
}

/** Um fato como o validador do roteiro visual o lê (id, valor, unidade e se pode sustentar texto). */
export interface VisualFactRef {
  id: string;
  value: string;
  unit: string | null;
  class: FactClass;
  supersededBy: string | null;
}

const numbersIn = (text: string): string[] =>
  text.match(/\d+(?:[.,]\d+)?/g)?.map((n) => n.replace(',', '.')) ?? [];

/**
 * O roteiro visual do A3 (M5b, ADR-046; HANDOFF §10.4). Cada item cita fatos que existem e podem sustentar (FACT ou INFERENCE, vigentes);
 * a referência, quando há, é uma imagem que o produto REALMENTE tem (`knownReferences`; `null` = não deu para ler a lista, então não se
 * confere); e o texto de um infográfico só leva números que os fatos citados dizem (medida inventada é erro).
 */
export function visualBlueprintProblems(
  items: readonly VisualItem[],
  facts: readonly VisualFactRef[],
  knownReferences: ReadonlySet<string> | null,
): string[] {
  const problems: string[] = [];
  const byId = new Map(facts.map((f) => [f.id, f]));
  for (const item of items) {
    const where = `visual_blueprint ${item.slot}`;
    const cited = item.fact_ids.map((id) => byId.get(id));
    item.fact_ids.forEach((id, i) => {
      const fact = cited[i];
      if (!fact) problems.push(`${where}: o fato ${id} não existe neste produto`);
      else if (fact.supersededBy !== null || !SUPPORTING_FACT_CLASSES.includes(fact.class)) {
        problems.push(
          `${where}: o fato ${id} não pode sustentar um ativo (use FACT ou INFERENCE vigente)`,
        );
      }
    });
    if (item.reference !== null && knownReferences !== null) {
      if (!knownReferences.has(normalizeUrl(item.reference.url))) {
        problems.push(
          `${where}: a referência ${item.reference.url} não é uma imagem do produto (veja list_product_media); sem referência real, deixe reference null`,
        );
      }
    }
    if (item.kind === 'infographic' && item.text_on_image !== null) {
      const allowed = new Set(
        cited.flatMap((f) => (f ? numbersIn(`${f.value} ${f.unit ?? ''}`) : [])),
      );
      for (const n of numbersIn(item.text_on_image)) {
        if (!allowed.has(n)) {
          problems.push(
            `${where}: o número ${n} do texto da imagem não está nos fatos citados; só escreva o que os fatos dizem`,
          );
        }
      }
    }
  }
  return problems;
}

/** Texto único para o `retryNote` e para a coluna `agent_tasks.error`. */
/**
 * O que o A4 não consegue consertar sem reescrever (ADR-060): o texto da promessa (`page.subheadline`) passa do limite do validador da
 * página. A recusa acontece AQUI, na cópia, para a página nunca nascer com um erro que só o redator resolve.
 */
export function copyStyleProblems(copy: CopyDoc): string[] {
  if (copy.status !== 'OK') return [];
  const sentences = sentenceCount(copy.page.subheadline);
  const words = wordCount(copy.page.subheadline);
  if (sentences <= PROMISE_LIMITS.sentences && words <= PROMISE_LIMITS.words) return [];
  return [
    `page.subheadline tem ${sentences} frase(s) e ${words} palavra(s); o máximo é ${PROMISE_LIMITS.sentences} frases e ${PROMISE_LIMITS.words} palavras: diga o que é e por que importa, e leve o resto para os benefícios`,
  ];
}

export function joinProblems(problems: readonly string[], max = 1_800): string {
  const text = problems.map((p, i) => `${i + 1}. ${p}`).join(' ');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
