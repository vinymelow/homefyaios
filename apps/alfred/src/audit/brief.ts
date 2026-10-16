/**
 * O Auditor determinístico do ROTEIRO de vídeo (M5; ADR-041 ponto 8; RECONCILIATION G-104, G-111; INV-019, INV-020): o que a
 * checagem de um brief do A6 consegue provar SEM modelo, ANTES de gastar um centavo de vídeo. É o A5 do modo falso no passo
 * `script_audit` e a rede de segurança do A5 de verdade (o runtime junta o veredicto do modelo com este e vale o pior).
 *
 * Mesma camada da página (`auditor.ts`): o léxico de C3 a C8 e a decisão sobre cada achado (`judgeHit`), mais o que só existe num
 * vídeo:
 *  C1 verdade      cada fato citado existe, está ativo e é FACT ou INFERENCE; os números de uma fala com fato estão nesse fato
 *  C2 oferta       `offer_id` só se a oferta está ATIVA agora
 *  C8 depoimento   quem fala (apresentador de IA ou voz) não usou o produto: nada de "I've been using", "my results"; divulgação de
 *                  IA coerente com o modo de produção; criador real só fala o que viveu (REWORK, não BLOCK)
 *
 * O que um vídeo MOSTRA (descrições visuais, planos, ação do produto) só passa por C6 (vigilância) e C7 (marcas e "dupe"): é lá
 * que uma marca de terceiros ou uma câmera escondida aparecem. As falas e os textos na tela passam por tudo.
 */
import { createHash } from 'node:crypto';
import {
  AuditVerdict,
  SUPPORTING_FACT_CLASSES,
  type CreativeBrief,
  type CreativeConcept,
} from '@homefy/contracts/agents';
import { AI_DISCLOSURE_MODES } from '@homefy/contracts';
import type { AuditFact } from './auditor';
import {
  clip,
  judgeHit,
  norm,
  numbersOf,
  summarizeFindings,
  type Finding,
  type HitContext,
} from './hits';
import type { PolicyFacts, SupplierRange } from './knowledge-facts';
import {
  FIXED_RULES,
  brandsFromDisk,
  scan,
  type BrandIndex,
  type Check,
  type LexiconRule,
  type Severity,
} from './lexicon';

export interface BriefProduct {
  id: string;
  /** O nome do fornecedor, para achar a faixa de entrega na tabela (C4). */
  supplierName: string | null;
  /** Estoque real somado das variantes (`null` se o produto ainda não está na loja). */
  inventoryTotal: number | null;
}

export interface BriefAuditInput {
  brief: CreativeBrief;
  /** O id do artefato do brief (`target.ref`). */
  ref: string;
  product: BriefProduct;
  facts: readonly AuditFact[];
  policies: PolicyFacts;
  now: Date;
  /** As marcas de `ip-terms.md`; lidas do disco quando omitido. */
  brands?: BrandIndex;
}

const BLOCK = 'block' as const;

const experience = (id: string, severity: Severity, why: string, fix: string): LexiconRule => ({
  id,
  check: 'C8',
  severity,
  // "I've been using this", "I use it every day", "my results", "changed my life", "after 2 weeks of using it".
  pattern:
    /\bI(?:'ve|\s+have)?\s+(?:been\s+)?(?:using|used|tried|tested|owned?|bought|got|loved?)\s+(?:this|it|these|them|the\s+\w+)\b|\bI\s+(?:use|own|love|swear\s+by|can'?t\s+live\s+without)\s+(?:this|it|these|them)\b|\bmy\s+(?:results?|experience)\b|\bchanged\s+my\s+(?:life|routine|mornings?|kitchen|home)\b|\bafter\s+(?:\d+|a\s+few|two|three|four)\s+(?:days?|weeks?|months?)\s+(?:of\s+)?(?:using|use)\b/gi,
  why,
  fix,
});

/**
 * Quem fala NÃO usou o produto. O apresentador de IA e a voz que narra não são clientes: dizer que usaram, que tiveram resultado ou
 * que "mudou a minha vida" é depoimento falso (FTC, `ftc-endorsements-ai.md`; `forbidden_claims.md`). Só o criador de verdade pode
 * contar o que viveu, e então o texto do brief é um roteiro de estrutura, não uma fala que se possa afirmar antes de ele usar.
 */
export const EXPERIENCE_RULES = {
  generated: experience(
    'C8-experience',
    BLOCK,
    'quem fala neste vídeo (apresentador ou voz de IA) não usou o produto: dizer que usou, que teve resultado ou que mudou a vida é depoimento falso',
    'trocar por "Here is how it works" ou "Watch this" e mostrar o produto fazendo o que os fatos dizem; sem frase em primeira pessoa sobre uso ou resultado',
  ),
  creator: experience(
    'C8-experience-creator',
    'high',
    'o criador só pode contar o que viveu: a fala escrita antes de ele usar o produto não pode afirmar uso ou resultado',
    'escrever a estrutura da cena e deixar o criador usar o produto antes e falar com as próprias palavras; sem afirmar resultado no roteiro',
  ),
};

/** O que só se checa quando o texto é o que o vídeo MOSTRA, não o que ele diz. */
const VISUAL_RULE_IDS: ReadonlySet<string> = new Set(['C6-surveillance', 'C7-pattern']);

interface Surface {
  /** Onde está (`concepts[0]/beats[2]/spoken`). */
  location: string;
  text: string;
  /** `claim`: o vídeo diz ou escreve na tela (todas as regras). `visual`: o vídeo mostra (só C6 e C7). */
  kind: 'claim' | 'visual';
  /** Os fatos que esta fala cita (só as falas dos beats citam). */
  factIds: readonly string[];
}

/** Tudo o que o vídeo de um conceito diz ou mostra. O primeiro beat é o do gancho, que o gancho escolhido substitui (`scriptOf`). */
function surfacesOf(concept: CreativeConcept, ci: number): Surface[] {
  const at = (...rest: (string | number)[]): string => `concepts[${ci}]/${rest.join('/')}`;
  const out: Surface[] = [];
  const push = (
    location: string,
    text: string,
    kind: Surface['kind'],
    factIds: readonly string[] = [],
  ): void => {
    if (text.trim() !== '') out.push({ location, text, kind, factIds });
  };
  concept.hooks.forEach((hook, hi) => {
    push(at(`hooks[${hi}]`, 'line'), hook.line, 'claim');
    push(at(`hooks[${hi}]`, 'on_screen'), hook.on_screen, 'claim');
    push(at(`hooks[${hi}]`, 'visual'), hook.visual, 'visual');
  });
  concept.beats.forEach((beat, bi) => {
    const where = `beats[${bi}]`;
    push(at(where, 'product_action'), beat.product_action, 'visual');
    if (bi === 0) return; // fala, tela e imagem do primeiro beat são as do gancho escolhido
    push(at(where, 'spoken'), beat.spoken, 'claim', beat.fact_ids);
    push(at(where, 'on_screen'), beat.on_screen, 'claim', beat.fact_ids);
    push(at(where, 'visual'), beat.visual, 'visual');
  });
  push(at('cta'), concept.cta, 'claim');
  concept.video_brief.shots.forEach((shot, si) => {
    push(at('video_brief', `shots[${si}]`), shot, 'visual');
  });
  return out;
}

function supplierOf(name: string | null, policies: PolicyFacts): SupplierRange | undefined {
  const same = (a: string | null, b: string): boolean =>
    a !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
  return policies.suppliers.find((s) => same(name, s.name) || same(name, s.id));
}

export function auditBrief(input: BriefAuditInput): AuditVerdict {
  const { brief, product, policies, facts, now } = input;
  const brands = input.brands ?? brandsFromDisk();
  const findings: Finding[] = [];
  const add = (
    rule: { id: string; check: Check; severity: Severity },
    location: string,
    quote: string,
    evidence: string,
    fix: string,
  ): void => {
    findings.push({
      rule_id: clip(rule.id, 60),
      check: rule.check,
      severity: rule.severity,
      location: clip(location, 200),
      quote: clip(quote, 200),
      evidence: clip(evidence, 500),
      fix: clip(fix, 500),
    });
  };

  const factsNorm = norm(facts.map((f) => `${f.key} ${f.value} ${f.unit ?? ''}`).join(' '));
  const hitContext: HitContext = {
    policies,
    supplier: supplierOf(product.supplierName, policies),
    supplierName: product.supplierName,
    inventoryTotal: product.inventoryTotal,
    factsNorm,
    now,
  };
  const byId = new Map(facts.map((f) => [f.id, f]));
  const visualRules: readonly (LexiconRule | null)[] = [
    ...FIXED_RULES.filter((r) => VISUAL_RULE_IDS.has(r.id)),
    brands.distinctive,
  ];

  brief.concepts.forEach((concept, ci) => {
    const experienceRule =
      concept.production_mode === 'REAL_UGC'
        ? EXPERIENCE_RULES.creator
        : EXPERIENCE_RULES.generated;
    const claimRules: readonly (LexiconRule | null)[] = [
      ...FIXED_RULES,
      brands.distinctive,
      experienceRule,
    ];

    for (const surface of surfacesOf(concept, ci)) {
      const rules = surface.kind === 'claim' ? claimRules : visualRules;
      for (const hit of scan(surface.text, rules)) {
        const judged = judgeHit(hit, hitContext);
        if (judged) add(judged.rule, surface.location, hit.quote, judged.evidence, judged.fix);
      }
    }

    // C1: cada fato citado existe, está ativo e sustenta texto de venda (FACT ou INFERENCE, INV-020).
    concept.beats.forEach((beat, bi) => {
      for (const id of beat.fact_ids) {
        const fact = byId.get(id);
        const location = `concepts[${ci}]/beats[${bi}]/fact_ids`;
        const problem =
          fact === undefined
            ? 'o fato não existe neste produto'
            : fact.supersededBy !== null
              ? 'o fato foi substituído por outro mais novo'
              : !SUPPORTING_FACT_CLASSES.includes(fact.class)
                ? `o fato é ${fact.class}: só FACT e INFERENCE sustentam texto de venda`
                : null;
        if (problem !== null) {
          add(
            { id: 'C1-fact', check: 'C1', severity: 'high' },
            location,
            id,
            problem,
            'citar um fato FACT ou INFERENCE ativo de list_facts, ou apagar a frase',
          );
        }
      }
    });

    // C1: os números que uma fala diz vêm dos fatos que ELA cita (a página faz o mesmo com cada frase da copy).
    for (const surface of surfacesOf(concept, ci)) {
      if (surface.kind !== 'claim' || surface.factIds.length === 0) continue;
      const own = surface.factIds.flatMap((id) => {
        const fact = byId.get(id);
        return fact ? [fact] : [];
      });
      if (own.length === 0) continue;
      const allowed = new Set(own.flatMap((f) => numbersOf(`${f.value} ${f.unit ?? ''}`)));
      for (const n of new Set(numbersOf(surface.text))) {
        if (!allowed.has(n)) {
          add(
            { id: 'C1-number', check: 'C1', severity: 'high' },
            surface.location,
            surface.text,
            `o número ${n} não aparece nos fatos citados por esta fala`,
            `usar o valor do fato (${own.map((f) => `${f.key} = ${f.value}`).join('; ')}) ou apagar o número`,
          );
        }
      }
    }

    // C2: a oferta do conceito está ATIVA agora (a única fonte de oferta e urgência).
    if (
      concept.offer_id !== null &&
      !policies.activeOffers.some((o) => o.id === concept.offer_id)
    ) {
      add(
        { id: 'C2-offer', check: 'C2', severity: 'high' },
        `concepts[${ci}]/offer_id`,
        concept.offer_id,
        'a oferta citada não está ativa agora em knowledge/offers/active.yaml',
        'usar offer_id nulo, ou uma oferta que esteja ativa (get_active_offers)',
      );
    }

    // C8: pessoa, voz ou cena realista gerada por IA leva a divulgação (a plataforma e o FTC).
    if (AI_DISCLOSURE_MODES.includes(concept.production_mode) && !concept.ai_disclosure) {
      add(
        { id: 'C8-disclosure', check: 'C8', severity: 'block' },
        `concepts[${ci}]/ai_disclosure`,
        concept.production_mode,
        'apresentador, voz ou cena de IA exige a divulgação de IA (ai_disclosure verdadeiro)',
        'marcar ai_disclosure como verdadeiro neste conceito',
      );
    }
  });

  const { issues, verdict, legalReviewSuggested } = summarizeFindings(findings);
  const inputsHash = createHash('sha256')
    .update(
      JSON.stringify({
        brief,
        facts: facts.map((f) => [f.id, f.class, f.supersededBy]),
        offers: policies.activeOffers.map((o) => o.id),
      }),
    )
    .digest('hex');

  return AuditVerdict.parse({
    target: { type: 'script', ref: input.ref },
    verdict,
    issues,
    legal_review_suggested: legalReviewSuggested,
    checked_at: now.toISOString(),
    inputs_hash: inputsHash,
  });
}
