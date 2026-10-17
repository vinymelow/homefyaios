/**
 * Quem revisa o quê (`creatives/review.ts`; M5, T-509; ADR-041 ponto 9; RECONCILIATION G-109): a regra é uma função PURA, então a mesma
 * entrada dá sempre a mesma saída e dá para provar cada borda (o vigésimo vídeo, o 25% exato) e a distribuição do sorteio. INV-011: o
 * que ninguém conseguiu conferir não é aprovado sem o dono, e uma categoria que o dono vem rejeitando volta a 100%.
 */
import { uuidv7 } from '@homefy/core';
import { describe, expect, it } from 'vitest';
import { loadCreativesConfig } from '../../src/creatives/config';
import {
  decideReview,
  samplingBucket,
  type ReviewHistory,
  type Sampling,
} from '../../src/creatives/review';

const sampling: Sampling = loadCreativesConfig().sampling;
const ID = '0197a5c0-0000-7000-8000-00000000a1b2';

const veteran: ReviewHistory = { passedBefore: 500, recentRejections: [] };
const subject = (creativeId = ID, hasUnknownCheck = false) => ({ creativeId, hasUnknownCheck });
/** Um id cujo sorteio cai FORA da amostra (≥ sample_pct) e outro DENTRO (< sample_pct). */
function idWhere(inSample: boolean): string {
  for (let i = 0; i < 10_000; i += 1) {
    const id = `0197a5c0-0000-7000-8000-${String(i).padStart(12, '0')}`;
    if (samplingBucket(id) < sampling.sample_pct === inSample) return id;
  }
  throw new Error('não achei um id com este sorteio');
}
const OUT = idWhere(false);
const IN = idWhere(true);

describe('os números vêm de creatives.yaml (G-109)', () => {
  it('20 primeiros, 20% depois, e 100% de volta com mais de 25% de rejeição nas últimas 10', () => {
    expect(sampling).toEqual({
      first_per_category: 20,
      sample_pct: 20,
      escalate_if_rejected_pct: 25,
      escalate_window: 10,
    });
  });
});

describe('os 20 primeiros da categoria vão TODOS ao dono', () => {
  it.each([
    [0, 'first_in_category'],
    [1, 'first_in_category'],
    [19, 'first_in_category'],
  ])('com %i vídeos aprovados pelo Auditor antes → %s', (passedBefore, reason) => {
    expect(decideReview(subject(OUT), { passedBefore, recentRejections: [] }, sampling)).toEqual({
      kind: 'required',
      reason,
    });
  });

  it('o vigésimo primeiro já não é "primeiro": sem amostra e sem rejeição, aprova sozinho', () => {
    expect(
      decideReview(subject(OUT), { passedBefore: 20, recentRejections: [] }, sampling),
    ).toEqual({ kind: 'auto_approved' });
  });

  it('o limite é um parâmetro: com first_per_category 3, o quarto já passa', () => {
    const small = { ...sampling, first_per_category: 3 };
    expect(decideReview(subject(OUT), { passedBefore: 2, recentRejections: [] }, small).kind).toBe(
      'required',
    );
    expect(decideReview(subject(OUT), { passedBefore: 3, recentRejections: [] }, small)).toEqual({
      kind: 'auto_approved',
    });
  });
});

describe('depois dos primeiros, 20% por um sorteio que só depende do id', () => {
  it('o vídeo sorteado vai ao dono e o outro é aprovado sem amostra', () => {
    expect(decideReview(subject(IN), veteran, sampling)).toEqual({
      kind: 'required',
      reason: 'sampled',
    });
    expect(decideReview(subject(OUT), veteran, sampling)).toEqual({ kind: 'auto_approved' });
  });

  it('o sorteio é reproduzível: a mesma conta dá a mesma resposta, sempre', () => {
    const first = decideReview(subject(IN), veteran, sampling);
    for (let i = 0; i < 50; i += 1)
      expect(decideReview(subject(IN), veteran, sampling)).toEqual(first);
    expect(samplingBucket(ID)).toBe(samplingBucket(ID));
    // Valores fixos: se a função de hash mudar, a amostra de todos os vídeos já decididos mudaria junto.
    expect(
      [0, 1, 2, 3, 4].map((n) => samplingBucket(`0197a5c0-0000-7000-8000-00000000000${n}`)),
    ).toEqual([72, 47, 46, 50, 35]);
    expect(samplingBucket(ID)).toBe(83);
  });

  it('o sorteio fica entre 0 e 99 e a fatia é de ~20% de verdade (10 mil ids, nunca Math.random)', () => {
    let inside = 0;
    const total = 10_000;
    for (let i = 0; i < total; i += 1) {
      const bucket = samplingBucket(uuidv7());
      expect(bucket).toBeGreaterThanOrEqual(0);
      expect(bucket).toBeLessThan(100);
      if (bucket < sampling.sample_pct) inside += 1;
    }
    expect(inside / total).toBeGreaterThan(0.18);
    expect(inside / total).toBeLessThan(0.22);
  });

  it('sample_pct 0 nunca amostra e 100 amostra tudo', () => {
    expect(decideReview(subject(IN), veteran, { ...sampling, sample_pct: 0 })).toEqual({
      kind: 'auto_approved',
    });
    expect(decideReview(subject(OUT), veteran, { ...sampling, sample_pct: 100 })).toEqual({
      kind: 'required',
      reason: 'sampled',
    });
  });
});

describe('a categoria que o dono vem rejeitando volta a 100%', () => {
  const rejections = (rejected: number, total: number): boolean[] =>
    Array.from({ length: total }, (_, i) => i < rejected);
  const decide = (recentRejections: boolean[]) =>
    decideReview(subject(OUT), { passedBefore: 500, recentRejections }, sampling);

  it('2 rejeições nas últimas 10 (20%): abaixo do limite, aprova sozinho', () => {
    expect(decide(rejections(2, 10))).toEqual({ kind: 'auto_approved' });
  });

  it('3 rejeições nas últimas 10 (30%): acima do limite, 100% ao dono', () => {
    expect(decide(rejections(3, 10))).toEqual({ kind: 'required', reason: 'rejection_rate_high' });
  });

  it('só as 10 mais novas contam: 5 rejeições recentes entre 20 revisões são 5 de 10, e escalam', () => {
    expect(decide(rejections(5, 20))).toEqual({ kind: 'required', reason: 'rejection_rate_high' });
  });

  it('o limite é estrito: 25% exato (1 de 4, janela 4) não escala; 2 de 4 escala', () => {
    const tight = { ...sampling, escalate_window: 4 };
    expect(
      decideReview(
        subject(OUT),
        { passedBefore: 500, recentRejections: [true, false, false, false] },
        tight,
      ),
    ).toEqual({ kind: 'auto_approved' });
    expect(
      decideReview(
        subject(OUT),
        { passedBefore: 500, recentRejections: [true, true, false, false] },
        tight,
      ),
    ).toEqual({ kind: 'required', reason: 'rejection_rate_high' });
  });

  it('só as revisões mais novas contam: uma rejeição antiga fora da janela é esquecida', () => {
    const old = [...Array.from({ length: 10 }, () => false), true, true, true, true];
    expect(
      decideReview(subject(OUT), { passedBefore: 500, recentRejections: old }, sampling),
    ).toEqual({ kind: 'auto_approved' });
  });

  it('sem nenhuma revisão não há taxa para comparar: a escalada não dispara', () => {
    expect(
      decideReview(subject(OUT), { passedBefore: 500, recentRejections: [] }, sampling),
    ).toEqual({ kind: 'auto_approved' });
  });

  it('a categoria rejeitada vai ao dono mesmo para o vídeo que o sorteio deixaria passar', () => {
    expect(
      decideReview(
        subject(OUT),
        { passedBefore: 500, recentRejections: [true, true, false, false, false] },
        sampling,
      ),
    ).toEqual({ kind: 'required', reason: 'rejection_rate_high' });
  });
});

describe('o que ninguém conseguiu conferir não passa sozinho (INV-011)', () => {
  it('uma checagem `unknown` leva ao dono mesmo na categoria madura, saudável e fora da amostra', () => {
    expect(decideReview(subject(OUT, true), veteran, sampling)).toEqual({
      kind: 'required',
      reason: 'visual_unverified',
    });
  });

  it('e esse é o motivo que vale quando mais de um se aplica', () => {
    expect(
      decideReview(
        subject(IN, true),
        { passedBefore: 0, recentRejections: [true, true, true] },
        sampling,
      ),
    ).toEqual({ kind: 'required', reason: 'visual_unverified' });
  });

  it('entre os demais, vale o "primeiro da categoria", depois a taxa de rejeição, depois a amostra', () => {
    const rejecting = [true, true, true];
    expect(
      decideReview(subject(IN), { passedBefore: 3, recentRejections: rejecting }, sampling),
    ).toEqual({ kind: 'required', reason: 'first_in_category' });
    expect(
      decideReview(subject(IN), { passedBefore: 500, recentRejections: rejecting }, sampling),
    ).toEqual({ kind: 'required', reason: 'rejection_rate_high' });
  });
});

describe('é pura', () => {
  it('não mexe nas entradas', () => {
    const history: ReviewHistory = { passedBefore: 5, recentRejections: [true, false] };
    const snapshot = JSON.stringify([history, sampling]);
    decideReview(subject(), history, sampling);
    expect(JSON.stringify([history, sampling])).toBe(snapshot);
  });
});
