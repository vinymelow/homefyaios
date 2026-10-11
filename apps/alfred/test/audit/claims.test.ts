/**
 * check_claims (T-210): "frase sem fato é sempre detectada" (INV-020). Testa a tabela inteira de combinações de classe e de
 * substituição, e confere que o contrato, o banco e esta checagem concordam sobre quais classes sustentam texto de venda.
 */
import { FACT_CLASSES, SUPPORTING_FACT_CLASSES, type FactClass } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import { checkClaims, type ClaimInput, type FactRef } from '../../src/audit/claims';

const P = 'p1';
const fact = (id: string, cls: FactClass, over: Partial<FactRef> = {}): FactRef => ({
  id,
  productId: P,
  key: `k.${id}`,
  class: cls,
  supersededBy: null,
  ...over,
});
const claim = (factIds: string[], over: Partial<ClaimInput> = {}): ClaimInput => ({
  claimId: 'c01',
  location: 'benefits[0]',
  text: 'Folds flat',
  factIds,
  ...over,
});

describe('check_claims', () => {
  it('a frase com FACT ou INFERENCE ativo passa', () => {
    for (const cls of ['FACT', 'INFERENCE'] as const) {
      expect(checkClaims([claim(['f1'])], [fact('f1', cls)], P)).toEqual({
        ok: true,
        checked: 1,
        problems: [],
      });
    }
  });

  it('uma frase sem fato é sempre detectada', () => {
    const report = checkClaims([claim([])], [fact('f1', 'FACT')], P);
    expect(report.ok).toBe(false);
    expect(report.problems).toEqual([
      {
        claimId: 'c01',
        location: 'benefits[0]',
        text: 'Folds flat',
        code: 'NO_FACTS',
        factIds: [],
        message: 'a frase não cita nenhum fato',
      },
    ]);
  });

  it('fato inexistente, ou de outro produto, é detectado e nomeado', () => {
    const facts = [fact('f1', 'FACT'), fact('f2', 'FACT', { productId: 'p2' })];
    const report = checkClaims([claim(['f1', 'f2', 'ghost'])], facts, P);
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatchObject({ code: 'UNKNOWN_FACT', factIds: ['f2', 'ghost'] });
  });

  it('CLAIM e UNVERIFIED sozinhos não sustentam; junto de um FACT ativo, a frase passa', () => {
    for (const cls of ['CLAIM', 'UNVERIFIED'] as const) {
      const report = checkClaims([claim(['f1'])], [fact('f1', cls)], P);
      expect(report.problems[0]).toMatchObject({ code: 'UNSUPPORTED', factIds: ['f1'] });
    }
    const mixed = [fact('f1', 'CLAIM'), fact('f2', 'FACT')];
    expect(checkClaims([claim(['f1', 'f2'])], mixed, P).ok).toBe(true);
  });

  it('o fato que sustentava foi substituído: a frase precisa ser refeita; se há outro ativo, passa', () => {
    const facts = [fact('f1', 'FACT', { supersededBy: 'f3' }), fact('f3', 'FACT')];
    expect(checkClaims([claim(['f1'])], facts, P).problems[0]).toMatchObject({
      code: 'SUPERSEDED_FACT',
      factIds: ['f1'],
    });
    expect(checkClaims([claim(['f1', 'f3'])], facts, P).ok).toBe(true);
    // Substituído e fraco desde o início não é "foi substituído": é fraco.
    const weak = [fact('f1', 'CLAIM', { supersededBy: 'f3' }), fact('f3', 'FACT')];
    expect(checkClaims([claim(['f1'])], weak, P).problems[0]?.code).toBe('UNSUPPORTED');
  });

  describe('a confirmação do dono (mesmo valor) não derruba a frase que citava o fato antigo (G-52)', () => {
    const withValue = (
      id: string,
      cls: FactClass,
      value: string,
      over: Partial<FactRef> = {},
    ): FactRef => fact(id, cls, { value, unit: null, ...over });

    it('o sucessor diz exatamente o mesmo: a frase continua sustentada', () => {
      const facts = [
        withValue('f1', 'INFERENCE', '30', { supersededBy: 'f2', unit: 'cm' }),
        withValue('f2', 'FACT', '30', { unit: 'cm' }),
      ];
      expect(checkClaims([claim(['f1'])], facts, P)).toMatchObject({ ok: true, problems: [] });
    });

    it('duas confirmações em cadeia também valem', () => {
      const facts = [
        withValue('f1', 'UNVERIFIED', 'steel', { supersededBy: 'f2' }),
        withValue('f2', 'FACT', 'steel', { supersededBy: 'f3' }),
        withValue('f3', 'FACT', 'steel'),
      ];
      // Quem confirmou um fato fraco (UNVERIFIED) o transformou em FACT: a frase que o citava passa a ter fato por trás.
      expect(checkClaims([claim(['f1'])], facts, P).ok).toBe(true);
      expect(checkClaims([claim(['f2'])], facts, P).ok).toBe(true);
    });

    it('o valor mudou em qualquer ponto da cadeia: o assunto mudou, a frase precisa ser refeita', () => {
      const changed = [
        withValue('f1', 'FACT', '30', { supersededBy: 'f2' }),
        withValue('f2', 'FACT', '35'),
      ];
      expect(checkClaims([claim(['f1'])], changed, P).problems[0]?.code).toBe('SUPERSEDED_FACT');
      const unit = [
        withValue('f1', 'FACT', '30', { supersededBy: 'f2', unit: 'cm' }),
        withValue('f2', 'FACT', '30', { unit: 'in' }),
      ];
      expect(checkClaims([claim(['f1'])], unit, P).problems[0]?.code).toBe('SUPERSEDED_FACT');
    });

    it('sem o valor (quem chama não o informou), substituído é sempre "mudou"', () => {
      const facts = [fact('f1', 'FACT', { supersededBy: 'f2' }), fact('f2', 'FACT')];
      expect(checkClaims([claim(['f1'])], facts, P).problems[0]?.code).toBe('SUPERSEDED_FACT');
    });

    it('sucessor que não está na lista, ou cadeia em ciclo, não sustenta nada', () => {
      const orphan = [withValue('f1', 'FACT', '30', { supersededBy: 'ghost' })];
      expect(checkClaims([claim(['f1'])], orphan, P).problems[0]?.code).toBe('SUPERSEDED_FACT');
      const loop = [
        withValue('f1', 'FACT', '30', { supersededBy: 'f2' }),
        withValue('f2', 'FACT', '30', { supersededBy: 'f1' }),
      ];
      expect(checkClaims([claim(['f1'])], loop, P).problems[0]?.code).toBe('SUPERSEDED_FACT');
    });
  });

  it('a tabela inteira: para cada classe e cada situação o resultado é o esperado', () => {
    for (const cls of FACT_CLASSES) {
      for (const superseded of [false, true]) {
        const f = fact('f1', cls, { supersededBy: superseded ? 'f9' : null });
        const supports = SUPPORTING_FACT_CLASSES.includes(cls);
        const code = checkClaims([claim(['f1'])], [f], P).problems[0]?.code;
        const expected =
          supports && !superseded ? undefined : supports ? 'SUPERSEDED_FACT' : 'UNSUPPORTED';
        expect(code, `${cls} ${superseded ? 'substituído' : 'ativo'}`).toBe(expected);
      }
    }
  });

  it('confere várias frases de uma vez e conta quantas olhou', () => {
    const facts = [fact('f1', 'FACT'), fact('f2', 'CLAIM')];
    const report = checkClaims(
      [
        claim(['f1'], { claimId: 'c01' }),
        claim(['f2'], { claimId: 'c02' }),
        claim([], { claimId: 'c03' }),
      ],
      facts,
      P,
    );
    expect(report.checked).toBe(3);
    expect(report.problems.map((p) => p.claimId)).toEqual(['c02', 'c03']);
  });

  it('o banco e o contrato concordam: as mesmas classes sustentam texto', () => {
    expect([...SUPPORTING_FACT_CLASSES]).toEqual(['FACT', 'INFERENCE']);
  });
});
