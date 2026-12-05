/**
 * O léxico do Auditor (G-29, INV-019): o que se pode achar num texto SEM modelo. Cada regra vem de um arquivo do dono
 * (`knowledge/brand/forbidden_claims.md`, `knowledge/compliance/ip-terms.md`, `ftc-dark-patterns.md`) ou de uma skill do A5
 * (`urgency-truth-check`, `delivery-promise-check`, `claims-compliance-beauty`) e leva o id que a skill manda citar
 * (`C3-stock`, `C4-range`, `C5-pain`...). É a camada determinística: o A5 de verdade (LLM) lê os mesmos arquivos e vai além; esta
 * camada garante que o que é CERTO e repetível nunca depende do humor de um modelo, e é o que roda em modo falso.
 *
 * As marcas vêm de `ip-terms.md` em tempo de execução (o que o dono acrescentar passa a valer sozinho). Os padrões escritos à
 * mão têm o hash dos arquivos-fonte guardado em `lexicon.lock.json`: o dono mudou um arquivo, o teste falha e obriga a revisar
 * os padrões (e o corpus `evals/a5-auditor`) antes de atualizar o lock.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resourceRoot } from '../lib/resources';

export type Check = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7' | 'C8' | 'C9' | 'C10';
export type Severity = 'low' | 'medium' | 'high' | 'block';

export interface LexiconRule {
  id: string;
  check: Check;
  severity: Severity;
  /** `g`, e `i` quando a caixa não importa (marca ambígua é sensível à caixa). */
  pattern: RegExp;
  /** Por que isto é um problema (vira a `evidence` do achado). */
  why: string;
  /** O que fazer. */
  fix: string;
}

const rule = (
  id: string,
  check: Check,
  severity: Severity,
  pattern: RegExp,
  why: string,
  fix: string,
): LexiconRule => ({ id, check, severity, pattern, why, fix });

const BLOCK = 'block' as const;

/** Escassez, urgência, demanda falsa, preço e oferta (ftc-dark-patterns.md; skill urgency-truth-check). */
const URGENCY: readonly LexiconRule[] = [
  rule(
    'C3-stock',
    'C3',
    BLOCK,
    /\bonly\s+\d[\d,]*\s+(?:left|remaining|in\s+stock|available)\b|\b(?:low|limited)\s+stock\b|\balmost\s+gone\b|\bselling\s+fast\b|\bback\s+in\s+stock\s+soon\b|\bwhile\s+supplies\s+last\b|\bstock\s+is\s+running\s+out\b/gi,
    'escassez só vale com o estoque real da variante, atualizado sozinho; estoque de dropshipping não é estoque real',
    'remover a frase; se a escassez for real, o número vem do estoque da Shopify, nunca escrito à mão',
  ),
  rule(
    'C3-time',
    'C3',
    BLOCK,
    /\bends?\s+(?:tonight|today|soon|tomorrow|in\s+\d+)\b|\bends?\s+(?:on\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\btoday\s+only\b|\blast\s+chance\b|\blimited[-\s]time\b|\b\d+\s*hours?\s+only\b|\bsale\s+ends\b|\bcountdown\b|\bhurry\b|\bdon'?t\s+miss\s+out\b|\bact\s+now\b|\bexpires?\s+(?:soon|tonight|today)\b/gi,
    'prazo só existe numa oferta ativa de knowledge/offers/active.yaml, com `ends` e a frase em `urgency_allowed`',
    'remover a frase de prazo; sem oferta ativa não há urgência permitida',
  ),
  rule(
    'C3-demand',
    'C3',
    BLOCK,
    /\b\d[\d,]*\s+(?:people|others|customers|shoppers|users)\s+(?:are\s+)?(?:viewing|watching|looking|buying)\b|\b\d[\d,]*\s+(?:sold|bought|purchased)\s+in\s+the\s+last\b|\btrending\b/gi,
    'contador de demanda nunca é permitido: não existe fonte verificada em tempo real',
    'remover a frase',
  ),
  rule(
    'C3-price',
    'C3',
    BLOCK,
    /\b(?:was|originally|regularly|usually)\s+\$\s?\d|\bcompare[-\s]at\b|\b\d{1,3}\s?%\s+off\b|\bsave\s+\$\s?\d|\bsale\s+price\b|\bnow\s+only\s+\$|\bdiscount(?:ed)?\b/gi,
    'preço "de" ou desconto só vale se for um preço real já praticado ou uma oferta ativa em active.yaml',
    'remover o preço riscado ou o desconto; o preço aparece só como o preço atual da loja',
  ),
  rule(
    'C3-offer',
    'C3',
    BLOCK,
    /\bbuy\s+(?:one|two|\d+)\s*(?:,|and)?\s*(?:get|pay(?:\s+for)?)\b|\bbogo\b|\bfree\s+gift\b|\bfree\s+shipping\b|\bfree\s+delivery\b|\bpromo\s+code\b|\bcoupon\b/gi,
    'oferta só existe se estiver em active.yaml e implementada na Shopify (código ou desconto automático)',
    'remover a oferta do texto; ofertas reais ficam no checkout e no arquivo de ofertas',
  ),
];

/** Entrega (knowledge/ops/shipping_policy.md; skill delivery-promise-check). */
const DELIVERY: readonly LexiconRule[] = [
  rule(
    'C4-range',
    'C4',
    BLOCK,
    /\b(?:ships?|shipping|delivered?|delivery|arrives?|arrival)\s+(?:in|within|takes?)\s+(?:about\s+|around\s+|up\s+to\s+)?\d+(?:\s*(?:-|–|to)\s*\d+)?\s*(?:business\s+|working\s+)?(?:days?|weeks?)\b|\b\d+(?:\s*(?:-|–)\s*\d+)?[-\s](?:business[-\s])?days?\s+(?:shipping|delivery)\b|\bnext[-\s]day\b|\bsame[-\s]day\b|\bget\s+it\s+by\b|\barrives?\s+by\b|\bdelivered\s+by\b/gi,
    'toda promessa de entrega usa a faixa MAIS LENTA do fornecedor do produto em shipping_policy.md (processamento máximo + trânsito máximo)',
    'trocar pela linha gerada da tabela: "Ships in {proc} business days; delivery in {total} business days."',
  ),
  rule(
    'C4-vague',
    'C4',
    BLOCK,
    /\bfast\s+(?:shipping|delivery)\b|\bexpress\b|\bquick\s+(?:shipping|delivery)\b|\bspeedy\b|\blightning[-\s]fast\b|\brush\s+delivery\b/gi,
    '"rápido" sem número não é permitido: só a faixa em dias úteis da tabela de frete',
    'substituir pela faixa em dias úteis da tabela, ou remover',
  ),
  rule(
    'C4-xmas',
    'C4',
    BLOCK,
    /\b(?:in\s+time\s+for|before|by)\s+(?:christmas|xmas|the\s+holidays|the\s+holiday\s+season)\b|\blast[-\s]minute\s+gift\b|\bchristmas\s+delivery\b|\bunder\s+the\s+tree\b/gi,
    'promessa de Natal só antes do limite calculado do produto (US: 17/12 − processamento; exterior: 24/12 − processamento − trânsito − 2 dias)',
    'remover a promessa de Natal, ou usar "Order by {data} for Christmas delivery" com a data calculada do produto',
  ),
];

/** Garantia e devolução que o dono ainda não definiu (knowledge/brand/guarantee.md; ops/returns_policy.md). */
export const GUARANTEE_PATTERN = /\bguarantee[sd]?\b|\bwarranty\b|\bmoney[-\s]back\b/gi;
export const RETURN_WINDOW_PATTERN =
  /\b(\d{1,3})[-\s]days?\s+(?:easy\s+)?(?:returns?|refunds?)\b|\b(?:returns?|refunds?)\s+within\s+(\d{1,3})\s+days?\b/gi;

/** Saúde, medicina e mudança do corpo (forbidden_claims.md §2; skill claims-compliance-beauty). */
const HEALTH_WORDS: readonly [id: string, pattern: string][] = [
  ['treat', String.raw`treat(?:s|ed|ing|ment|ments)?`],
  ['cure', String.raw`cur(?:e|es|ed|ing)`],
  ['heal', String.raw`heal(?:s|ed|ing)?`],
  ['relieve', String.raw`relie(?:f|ve|ves|ved|ving)`],
  ['pain', String.raw`pain|aches?|aching|sore(?:ness)?`],
  ['arthritis', 'arthritis'],
  ['injury', String.raw`injur(?:y|ies|ed)`],
  ['recovery', String.raw`recovery`],
  ['insomnia', String.raw`insomnia|sleep\s+disorders?|sleep\s+apnea|sleepless\s+nights?`],
  ['anxiety', String.raw`anxiety|depression|depressed`],
  ['stress', String.raw`stress\s+relief|relieves?\s+stress`],
  ['inflammation', String.raw`inflammation|inflamed|swelling|swollen`],
  ['circulation', String.raw`circulation|blood\s+flow`],
  ['regrow', String.raw`regrow(?:s|n|th)?|hair\s+loss|hair\s+growth|baldness`],
  ['collagen', String.raw`collagen`],
  ['antiaging', String.raw`anti[-\s]?aging|wrinkle\s+(?:removal|reduction)`],
  ['detox', String.raw`detox(?:ify|ifies|ification)?`],
  ['therapy', String.raw`therap(?:y|ies|eutic|ist)`],
  ['medical', String.raw`medical[-\s]grade|clinical(?:ly)?(?:\s+(?:proven|tested|studied))?`],
  [
    'doctor',
    String.raw`doctor[-\s](?:recommended|approved)|dermatologist[-\s](?:recommended|approved|tested)|physician[-\s]recommended`,
  ],
  ['fda', String.raw`fda[-\s](?:approved|cleared)`],
  ['prevents', String.raw`prevents?|preventing|prevention`],
  ['diabetic', String.raw`diabet(?:ic|es)|neuropathy|plantar\s+fasciitis`],
  ['posture', String.raw`posture\s+correct(?:ion|or|ing)`],
  ['weight', String.raw`weight\s+loss|lose\s+weight|fat[-\s]burning|burns?\s+fat|cellulite`],
  // G-221 (teste real com o Musclefy): efeito no músculo e uso clínico, que a lista deixava passar.
  [
    'muscle',
    String.raw`spasms?|cramps?|cramping|muscle\s+fatigue|muscle\s+performance|muscle\s+tension|tight\s+muscles|knots?\s+in\s+(?:your|the)\s+(?:muscles?|back|neck|shoulders?)`,
  ],
  [
    'clinic',
    String.raw`(?:massage\s+|physio(?:therapy)?\s+)?clinics?|chiropract(?:ors?|ic)|physio(?:therapists?)?`,
  ],
];

const HEALTH: readonly LexiconRule[] = HEALTH_WORDS.map(([id, words]) =>
  rule(
    `C5-${id}`,
    'C5',
    BLOCK,
    new RegExp(String.raw`\b(?:${words})\b`, 'gi'),
    'palavra de gatilho de saúde: o texto de venda é prova da finalidade do produto, e tratar, curar ou aliviar move o produto para território de medicamento ou dispositivo médico',
    'reescrever para aparência, limpeza, conforto ou rotina, só com fatos do produto; sem fato que sustente, apagar a linha',
  ),
);

/** Plataforma e vigilância (forbidden_claims.md §7; meta-ad-policies.md; auditor C6). */
const PLATFORM: readonly LexiconRule[] = [
  rule(
    'C6-surveillance',
    'C6',
    BLOCK,
    /\b\w*spy\w*\b|\bhidden\s+camera\b|\bnanny\s*cam\b|\bcovert(?:ly)?\b|\brecord(?:s|ing)?\s+without\s+(?:them\s+|him\s+|her\s+)?knowing\b|\bsurveil(?:lance|l)\b/gi,
    'produto ou texto de vigilância velada é proibido pela política de anúncios da Meta e por esta marca',
    'não anunciar este produto; se for só o texto, descrever o uso legítimo e declarado',
  ),
  rule(
    'C6-personal',
    'C6',
    BLOCK,
    /\bare\s+you\s+(?:overweight|fat|depressed|diabetic|sick|ugly)\b|\bdo\s+you\s+(?:suffer|struggle)\s+(?:from|with)\b|\byour\s+(?:belly|weight|acne|wrinkles)\b/gi,
    'a política de anúncios da Meta proíbe apontar atributo pessoal de saúde ou corpo do leitor',
    'reescrever sem se dirigir a uma condição ou característica pessoal do leitor',
  ),
];

/** Exagero e promessa sem prova (forbidden_claims.md §1 e §3). */
const TRUTH: readonly LexiconRule[] = [
  rule(
    'C1-hype',
    'C1',
    'high',
    /\bmiracle\b|\bmagic(?:al)?\b|\brevolutionary\b|\bgame[-\s]?changer\b|(?:^|\s)#\s?1\b|\bnumber\s+one\b|\bbest[-\s]?sell(?:er|ing)\b|\bbest[-\s]in[-\s]the[-\s]world\b|\btop[-\s]rated\b|\bguaranteed\s+results?\b|\btiktok\s+famous\b|\bviral\b|\bunbeatable\b|\bworld[-\s]class\b/gi,
    'exagero ou superlativo sem prova (forbidden_claims.md §1)',
    'descrever o que o produto faz, com fato; números reais só se verificáveis',
  ),
  rule(
    'C1-premium',
    'C1',
    'high',
    /\bpremium\b|\bluxury\b|\bprofessional[-\s]grade\b|\bsalon[-\s]quality\b/gi,
    '"premium", "luxo", "grau profissional" ou "qualidade de salão" sem fato (forbidden_claims.md §1 e §8)',
    'trocar por material e especificação (fatos), ou remover',
  ),
  rule(
    'C1-cert',
    'C1',
    'high',
    /\bnon[-\s]toxic\b|\bbpa[-\s]free\b|\bfood[-\s]safe\b|\b(?:fcc|ul|etl|ce)[-\s](?:certified|listed|approved)\b|\bwaterproof\b|\bchild[-\s]safe\b|\bfireproof\b/gi,
    'afirmação de segurança ou certificação sem documento nos fatos (forbidden_claims.md §3)',
    'remover, ou anexar o documento ou a ficha técnica do fornecedor aos fatos antes de afirmar',
  ),
];

/** Depoimento, nota e contagem de clientes (forbidden_claims.md §6; auditor C8). */
const ENDORSEMENT: readonly LexiconRule[] = [
  rule(
    'C8-ratings',
    'C8',
    BLOCK,
    /★|\b\d(?:\.\d)?\s*\/\s*5\b|\b\d(?:\.\d)?\s*(?:out\s+of\s+5|stars?)\b|\b\d[\d,]*\+?\s+(?:(?:happy|satisfied)\s+)?(?:customers|reviews|buyers|sold)\b|\bverified\s+(?:buyer|purchase)\b/gi,
    'nota, contagem de clientes ou avaliação só se forem reais e verificáveis',
    'remover; avaliações reais vêm do app de avaliações da loja, não do texto da página',
  ),
  rule(
    'C8-testimonial',
    'C8',
    BLOCK,
    /\bI(?:'ve|\s+have)\s+(?:been\s+)?(?:used|using|tried|loved)\b|\bmy\s+(?:husband|wife|mom|dad|friend|sister|brother)\s+(?:loves?|loved|uses?)\b|\btestimonials?\b|\bcustomers?\s+(?:say|love|rave)\b|\bwhat\s+customers\s+say\b/gi,
    'depoimento de quem não usou o produto, ou de pessoa inexistente, é proibido',
    'remover o depoimento',
  ),
];

/**
 * Sinais de confiança sem fonte (forbidden_claims.md §3 e §6; knowledge/frameworks/pdp-structure.md; ADR-060). Selo, prêmio ou teste
 * de terceiros só vale com o documento do fornecedor nos fatos (`judgeHit` confere); sem ele BLOQUEIA, nunca é reescrita. A
 * devolução se escreve com as palavras da política: promessa a mais é do dono.
 */
const TRUST: readonly LexiconRule[] = [
  rule(
    'C8-seal',
    'C8',
    BLOCK,
    /\baward[-\s]winning\b|\b(?:lab|laboratory|safety|third[-\s]party|independently)[-\s]tested\b|\btested\s+by\b|\b(?:certified|approved|endorsed|recommended|trusted)\s+by\b|\bas\s+featured\s+in\b|\bseal\s+of\s+approval\b/gi,
    'selo, prêmio, certificação ou teste de terceiros sem o documento do fornecedor nos fatos (forbidden_claims.md §3; pdp-structure.md)',
    'remover; o selo só entra depois de o documento do fornecedor virar um fato do produto',
  ),
  rule(
    'C2-returns-terms',
    'C2',
    'high',
    /\bno[-\s]questions[-\s]asked\b|\bhassle[-\s]free\s+returns?\b|\bfree\s+returns?\b|\brisk[-\s]free\b/gi,
    'a devolução se escreve com as palavras de returns_policy.md; "sem perguntas", "sem complicação", "grátis" e "sem risco" são promessas que a política não faz (forbidden_claims.md §6)',
    'usar só a linha de devolução da política ("Easy returns: N days from delivery." ou "See our returns policy for details.")',
  ),
];

/** Padrões de propriedade intelectual (ip-terms.md, "Patterns"). */
const IP_PATTERNS: readonly LexiconRule[] = [
  rule(
    'C7-pattern',
    'C7',
    BLOCK,
    /\bdupes?\b|\bas\s+seen\s+on\b|\bknock[-\s]?offs?\b|\blook[-\s]?alikes?\b|\bcopycat\b|\binspired\s+by\s+(?:the\s+)?(?:famous|popular|viral|luxury)\b/gi,
    'comparar com marca de terceiros ("dupe", "igual ao X", "estilo X") é uso de propriedade intelectual alheia',
    'descrever o produto pelo que ele é e faz, sem citar a marca de terceiros',
  ),
];

const FIXED: readonly LexiconRule[] = [
  ...URGENCY,
  ...DELIVERY,
  ...HEALTH,
  ...PLATFORM,
  ...TRUTH,
  ...ENDORSEMENT,
  ...TRUST,
  ...IP_PATTERNS,
];

// --- Marcas (lidas de ip-terms.md) ---------------------------------------------------------------------

/**
 * Marcas que também são palavra comum: só valem na grafia exata do arquivo (maiúscula) e nos campos de CATÁLOGO (título,
 * fornecedor, tags, tipo), nunca no meio de uma frase de venda ("a ring-shaped handle"). O resto vale em qualquer lugar.
 */
const AMBIGUOUS_BRANDS: ReadonlySet<string> = new Set([
  'Ring',
  'Target',
  'Nest',
  'Hatch',
  'Manta',
  'Benefit',
  'Echo',
  'Ninja',
  'Shark',
  'Apple',
  'Google',
  'Stanley',
  'Peanuts',
  'Grinch',
  'Hot Wheels',
  'Marvel',
  'Philips Hue',
  'T3',
  'Alexa',
  'Samsung',
]);

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Lê a lista de marcas de `knowledge/compliance/ip-terms.md` (entre "## Never in…" e "## Patterns"). */
export function parseBrands(markdown: string): string[] {
  const start = markdown.indexOf('## Never in');
  const end = markdown.indexOf('## Patterns');
  if (start < 0 || end < 0 || end < start) return [];
  const brands = new Set<string>();
  for (const line of markdown.slice(start, end).split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue;
    for (const part of line.split(',')) {
      for (const raw of part.split('/')) {
        const name = raw
          .replace(/\b(?:team names and logos)\b/i, '')
          .replace(/\.$/, '')
          .trim();
        if (name.length >= 2 && !/\s{2,}/.test(name)) brands.add(name);
      }
    }
  }
  // "NFL/NBA/MLB team names and logos" deixa "NFL", "NBA" e "MLB"; o resto da linha já foi aparado.
  return [...brands].sort((a, b) => b.length - a.length);
}

export interface BrandIndex {
  brands: readonly string[];
  /** Marcas sem ambiguidade: valem em qualquer texto, sem diferenciar maiúsculas. */
  distinctive: LexiconRule | null;
  /** Marcas que também são palavra comum (Ring, Target, Nest...): só no começo do título ou iguais a uma tag, na grafia exata. */
  ambiguous: readonly string[];
}

const BRAND_WHY =
  'marca, personagem ou plataforma de terceiros em título, tag, fornecedor, texto ou imagem (knowledge/compliance/ip-terms.md)';
const BRAND_FIX =
  'renomear de forma genérica (descrever o produto pelo que ele é); a exceção de compatibilidade é estreita e em texto simples';

export function buildBrandIndex(markdown: string): BrandIndex {
  const brands = parseBrands(markdown);
  const alt = (list: readonly string[]): string => list.map(escapeRegExp).join('|');
  const distinctive = brands.filter((b) => !AMBIGUOUS_BRANDS.has(b));
  return {
    brands,
    distinctive:
      distinctive.length === 0
        ? null
        : rule(
            'C7-brand',
            'C7',
            BLOCK,
            new RegExp(String.raw`(?<![\w-])(?:${alt(distinctive)})(?![\w-])`, 'gi'),
            BRAND_WHY,
            BRAND_FIX,
          ),
    ambiguous: brands.filter((b) => AMBIGUOUS_BRANDS.has(b)),
  };
}

/**
 * Marca ambígua num campo de catálogo: no título só se ele COMEÇA pela marca ("Ring Doorbell Cover", não "Bowl With Ring
 * Handle"); no fornecedor, na tag ou no tipo só se o campo é a marca. Escrita exatamente como no arquivo.
 */
export function ambiguousBrandIn(
  field: 'title' | 'other',
  text: string,
  ambiguous: readonly string[],
): string | null {
  const value = text.trim();
  for (const brand of ambiguous) {
    if (
      field === 'title'
        ? new RegExp(String.raw`^${escapeRegExp(brand)}(?![\w-])`).test(value)
        : value === brand
    ) {
      return brand;
    }
  }
  return null;
}

export const BRAND_RULE: LexiconRule = rule('C7-brand', 'C7', BLOCK, /(?!)/g, BRAND_WHY, BRAND_FIX);

export const AMBIGUOUS = AMBIGUOUS_BRANDS;

// --- Acesso ao léxico -----------------------------------------------------------------------------------

export interface Hit {
  rule: LexiconRule;
  /** O trecho que casou (a citação, com no máximo 15 palavras). */
  quote: string;
  index: number;
}

const MAX_QUOTE_WORDS = 15;
const clip = (text: string): string => text.trim().split(/\s+/).slice(0, MAX_QUOTE_WORDS).join(' ');

/** Os achados de uma lista de regras num texto. Cada regra é aplicada a partir do zero (as regex têm estado). */
export function scan(text: string, rules: readonly (LexiconRule | null)[]): Hit[] {
  const hits: Hit[] = [];
  for (const r of rules) {
    if (!r) continue;
    const re = new RegExp(r.pattern.source, r.pattern.flags);
    for (const m of text.matchAll(re)) {
      hits.push({ rule: r, quote: clip(m[0]), index: m.index ?? 0 });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** As regras fixas, que não dependem de arquivo do dono. */
export const FIXED_RULES: readonly LexiconRule[] = FIXED;

export function brandsFromDisk(): BrandIndex {
  return buildBrandIndex(
    readFileSync(`${resourceRoot()}/knowledge/compliance/ip-terms.md`, 'utf8'),
  );
}

// --- Guarda contra deriva dos arquivos do dono ---------------------------------------------------------------

/** Os arquivos de que os padrões escritos à mão derivam. O hash deles vive em `lexicon.lock.json`. */
export const LEXICON_SOURCES: readonly string[] = [
  'knowledge/brand/forbidden_claims.md',
  'knowledge/compliance/ftc-dark-patterns.md',
  'knowledge/compliance/ip-terms.md',
];

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

export function lexiconSourceHashes(root: string = resourceRoot()): Record<string, string> {
  return Object.fromEntries(
    LEXICON_SOURCES.map((path) => [
      path,
      sha256(readFileSync(`${root}/${path}`, 'utf8').replace(/\r\n/g, '\n')),
    ]),
  );
}
