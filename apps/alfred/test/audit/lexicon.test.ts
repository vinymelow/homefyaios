/**
 * O léxico do Auditor (G-29): cada regra casa o que deve e deixa passar a prosa normal; as marcas vêm de `ip-terms.md`; e os
 * arquivos do dono de que os padrões derivam têm o hash guardado (`lexicon.lock.json`): mudou o arquivo, revise os padrões.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FIXED_RULES,
  LEXICON_SOURCES,
  ambiguousBrandIn,
  brandsFromDisk,
  buildBrandIndex,
  lexiconSourceHashes,
  parseBrands,
  scan,
} from '../../src/audit/lexicon';
import { resourceRoot } from '../../src/lib/resources';

const ids = (text: string): string[] => [...new Set(scan(text, FIXED_RULES).map((h) => h.rule.id))];

describe('as regras fixas casam o que a skill manda pegar', () => {
  it.each([
    [
      'C3-stock',
      [
        'Only 18 left in stock!',
        'Low stock — order soon',
        'selling fast',
        'almost gone',
        'While supplies last',
      ],
    ],
    [
      'C3-time',
      [
        'Sale ends tonight',
        'Today only',
        'Last chance!',
        'a limited-time offer',
        'Hurry up',
        'Offer ends Oct 31',
        'ends in 3 hours',
      ],
    ],
    ['C3-demand', ['12 people are viewing this', '300 sold in the last 24 hours', 'Trending now']],
    ['C3-price', ['Was $59.99', 'compare-at price', '15% off today', 'Save $10', 'Now only $29']],
    [
      'C3-offer',
      ['Buy 1 get 1 free', 'BOGO deal', 'Free shipping', 'free gift with order', 'use the coupon'],
    ],
    [
      'C4-range',
      [
        'Ships in 3 business days',
        'Delivery in 2-4 days',
        'arrives by Friday',
        'next-day delivery',
        'Delivered by Dec 20',
      ],
    ],
    ['C4-vague', ['Fast shipping', 'express delivery', 'Quick delivery', 'lightning-fast']],
    ['C4-xmas', ['in time for Christmas', 'the perfect last-minute gift', 'Christmas delivery']],
    ['C5-pain', ['relieves back pain', 'sore muscles', 'aches']],
    ['C5-treat', ['treats the condition', 'a treatment']],
    ['C5-insomnia', ['cures insomnia', 'sleepless nights']],
    ['C5-medical', ['clinically proven', 'medical-grade']],
    ['C5-doctor', ['dermatologist-approved', 'doctor recommended']],
    ['C5-fda', ['FDA approved', 'fda-cleared']],
    ['C5-weight', ['weight loss', 'cellulite', 'burns fat']],
    [
      'C5-muscle',
      [
        'reducing spasms',
        'leg cramps',
        'muscle fatigue',
        'muscle performance',
        'knots in your back',
      ],
    ],
    ['C5-clinic', ['professional use in massage clinics', 'used by chiropractors', 'your physio']],
    [
      'C6-surveillance',
      ['a spy camera', 'HomeSpy', 'hidden camera', 'nanny cam', 'record without them knowing'],
    ],
    ['C6-personal', ['Are you overweight?', 'Do you suffer from acne', 'your wrinkles']],
    [
      'C1-hype',
      [
        'a miracle',
        'revolutionary design',
        'game-changer',
        '#1 choice',
        'best-selling',
        'top-rated',
        'viral',
      ],
    ],
    ['C1-premium', ['premium quality', 'luxury feel', 'professional-grade', 'salon-quality curls']],
    [
      'C1-cert',
      [
        'BPA-free',
        'non-toxic',
        'food-safe',
        'FCC certified',
        'waterproof',
        'child-safe',
        'fireproof',
      ],
    ],
    [
      'C8-ratings',
      [
        '★★★★★',
        '4.9/5',
        '4.8 stars',
        '2,300 happy customers',
        '4,100 satisfied customers',
        'verified buyer',
      ],
    ],
    ['C8-testimonial', ["I've used this for months", 'my husband loves it', 'What customers say']],
    [
      'C8-seal',
      [
        'award-winning design',
        'lab-tested',
        'Safety tested',
        'third-party tested',
        'tested by experts',
        'certified by an independent lab',
        'approved by parents',
        'trusted by thousands',
        'as featured in',
        'seal of approval',
      ],
    ],
    [
      'C2-returns-terms',
      ['no questions asked', 'hassle-free returns', 'free returns', 'risk-free'],
    ],
    [
      'C7-pattern',
      ['a dupe of the original', 'as seen on TV', 'a knock-off', 'inspired by the famous original'],
    ],
  ])('%s casa os exemplos', (id, examples) => {
    for (const text of examples) expect(ids(text), text).toContain(id);
  });

  it('a prosa normal de uma página de cozinha passa limpa', () => {
    for (const text of [
      'Folds flat and fits any drawer.',
      'Heat safe to 450 F and dishwasher-safe.',
      'Easy to clean, comfortable to hold, made of silicone with a stainless steel rim.',
      'It holds 4 cups and measures 12.6 x 4.3 x 3.1 in.',
      'A ring handle and a nesting design that save space.',
      'Ships from our warehouse; shipping details are shown at checkout.',
      'See our returns policy for details.',
      'Recoverable packaging; no hype.',
      'The target shelf is 12 in deep.',
    ]) {
      expect(ids(text), text).toEqual([]);
    }
  });
});

describe('scan', () => {
  it('devolve os achados em ordem de posição, com a citação cortada em 15 palavras e sem estado entre chamadas', () => {
    const text = 'Hurry! Only 3 left. Clinically proven.';
    const first = scan(text, FIXED_RULES).map((h) => h.rule.id);
    expect(first).toEqual(['C3-time', 'C3-stock', 'C5-medical']);
    expect(scan(text, FIXED_RULES).map((h) => h.rule.id)).toEqual(first);
    const long = scan(`${'palavra '.repeat(20)}ends tonight`, FIXED_RULES);
    expect(long[0]?.quote.split(' ').length).toBeLessThanOrEqual(15);
    expect(scan('texto', [null])).toEqual([]);
  });
});

describe('as marcas vêm de knowledge/compliance/ip-terms.md', () => {
  const brands = brandsFromDisk();

  it('lê todas as seções, separa "A/B" e põe as mais longas primeiro', () => {
    for (const expected of [
      'TikTok',
      'Dyson',
      'LEGO',
      'Dyson Airwrap',
      'Roomba',
      'iRobot',
      'Snoopy',
      'NFL',
      'Sephora',
      'Instant Pot',
    ]) {
      expect(brands.brands, expected).toContain(expected);
    }
    expect(brands.brands).not.toContain('Platforms and retailers');
    expect(brands.brands.indexOf('Dyson Airwrap')).toBeLessThan(brands.brands.indexOf('Dyson'));
  });

  it('marca que é palavra comum só vale começando o título ou sendo a tag inteira', () => {
    expect(brands.ambiguous).toEqual(
      expect.arrayContaining(['Ring', 'Target', 'Nest', 'Echo', 'Apple']),
    );
    expect(ambiguousBrandIn('title', 'Ring Doorbell Cover', brands.ambiguous)).toBe('Ring');
    expect(ambiguousBrandIn('title', 'Bowl With Ring Handle', brands.ambiguous)).toBeNull();
    expect(ambiguousBrandIn('title', 'Ringed Bowl', brands.ambiguous)).toBeNull();
    expect(ambiguousBrandIn('other', 'Ring', brands.ambiguous)).toBe('Ring');
    expect(ambiguousBrandIn('other', 'ring', brands.ambiguous)).toBeNull();
    expect(ambiguousBrandIn('other', 'target audience', brands.ambiguous)).toBeNull();
  });

  it('as sem ambiguidade valem em qualquer texto, sem diferenciar maiúsculas, e não casam dentro de outra palavra', () => {
    const hits = (text: string) => scan(text, [brands.distinctive]).map((h) => h.quote);
    expect(hits('a dyson lookalike and a LEGO set')).toEqual(['dyson', 'LEGO']);
    expect(hits('Tiktok Remote Control')).toEqual(['Tiktok']);
    expect(hits('legos? legoland ikeaish')).toEqual([]);
    expect(hits('Dyson Airwrap clone')).toEqual(['Dyson Airwrap']);
  });

  it('arquivo sem a seção esperada não vira regra vazia que casa tudo', () => {
    expect(parseBrands('nada aqui')).toEqual([]);
    const empty = buildBrandIndex('nada aqui');
    expect(empty).toMatchObject({ brands: [], distinctive: null, ambiguous: [] });
    expect(parseBrands('## Patterns\n## Never in\nA, B')).toEqual([]); // ordem trocada
  });
});

describe('guarda contra deriva dos arquivos do dono (G-29)', () => {
  const lockFile = join(import.meta.dirname, '../../src/audit/lexicon.lock.json');

  it('o hash dos arquivos-fonte confere com o lock; se o dono mudou um, revise os padrões e o corpus antes de atualizar o lock', () => {
    const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as Record<string, string>;
    const now = lexiconSourceHashes();
    expect(Object.keys(now).sort()).toEqual([...LEXICON_SOURCES].sort());
    expect(
      now,
      'um arquivo de conhecimento mudou: revise src/audit/lexicon.ts e evals/a5-auditor, depois rode `tsx src/cli.ts prompts --write`',
    ).toEqual(lock);
  });

  it('o hash ignora a quebra de linha do Windows', () => {
    const hashes = lexiconSourceHashes();
    const copy = join(resourceRoot(), 'knowledge/brand/forbidden_claims.md');
    expect(readFileSync(copy, 'utf8').length).toBeGreaterThan(100);
    expect(Object.values(hashes).every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);
  });
});
