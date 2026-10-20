/**
 * Os textos e as contas da tela Criativos (§13.5, M5): funções puras. Todo código do contrato precisa de texto em português (o tipo
 * exige; um teste confere que nada ficou de fora), e o dinheiro é inteiro e sobe para o centavo seguinte (INV-010).
 */
import {
  CHECK_IDS,
  CHECK_RESULTS,
  CREATIVE_STATUSES,
  REJECTED_BY,
  REVIEW_REASONS,
  REVIEW_REQUIRED_REASONS,
  VIDEO_PROVIDER_IDS,
} from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_VERDICT_LABEL,
  buildMatrix,
  canAppeal,
  canApprove,
  canReject,
  CHECK_LABEL,
  CHECK_RESULT_LABEL,
  checkLabel,
  checksSummary,
  countGroups,
  CREATIVE_STATUS_LABEL,
  CREATIVE_STATUS_SHORT,
  describeCounts,
  durationText,
  isSimulated,
  PROVIDER_LABEL,
  REJECTED_BY_LABEL,
  REVIEW_REASON_LABEL,
  REVIEW_REASON_ORDER,
  REVIEW_REQUIRED_LABEL,
  roundEstimate,
  runStepText,
  splitAngle,
} from '@/lib/creatives';
import { counts, creativeView, creativesOptions } from './components/support';

describe('os textos cobrem todo código do contrato', () => {
  it.each([
    ['estados', CREATIVE_STATUSES, CREATIVE_STATUS_LABEL],
    ['estados (curto)', CREATIVE_STATUSES, CREATIVE_STATUS_SHORT],
    ['checagens', CHECK_IDS, CHECK_LABEL],
    ['resultados das checagens', CHECK_RESULTS, CHECK_RESULT_LABEL],
    ['motivos da rejeição', REVIEW_REASONS, REVIEW_REASON_LABEL],
    ['por que está na revisão', REVIEW_REQUIRED_REASONS, REVIEW_REQUIRED_LABEL],
    ['quem rejeitou', REJECTED_BY, REJECTED_BY_LABEL],
    ['provedores', VIDEO_PROVIDER_IDS, PROVIDER_LABEL],
  ] as const)('%s', (_name, codes, labels) => {
    for (const code of codes) {
      expect((labels as Record<string, string>)[code], code).toBeTruthy();
    }
    expect(Object.keys(labels).sort()).toEqual([...codes].sort());
  });

  it('as teclas 1 a 5 do modo revisão são os cinco motivos, na ordem do contrato', () => {
    expect(REVIEW_REASON_ORDER).toEqual([...REVIEW_REASONS]);
    expect(REVIEW_REASON_ORDER).toHaveLength(5);
  });

  it('uma checagem que uma versão mais nova invente aparece pelo código, nunca como erro', () => {
    expect(checkLabel('CK-FORMAT')).toBe('Formato do arquivo');
    expect(checkLabel('CK-NOVA')).toBe('CK-NOVA');
    expect(checkLabel('constructor')).toBe('constructor');
    expect(AUDIT_VERDICT_LABEL.BLOCK).toBe('Auditor: bloqueou');
  });
});

describe('o que se pode fazer com um vídeo', () => {
  it('aprovar só o que espera o dono; rejeitar também o que o motor aprovou sem amostra', () => {
    const only = (predicate: (c: { status: never; rejectedBy: never }) => boolean) =>
      CREATIVE_STATUSES.filter((status) => predicate({ status, rejectedBy: null } as never));
    expect(only(canApprove)).toEqual(['in_review']);
    expect(only(canReject)).toEqual(['in_review', 'approved']);
  });

  it('recurso só do que o AUDITOR rejeitou (nunca as checagens, que são objetivas, nem o próprio dono)', () => {
    expect(canAppeal({ status: 'rejected', rejectedBy: 'auditor' })).toBe(true);
    expect(canAppeal({ status: 'rejected', rejectedBy: 'checks' })).toBe(false);
    expect(canAppeal({ status: 'rejected', rejectedBy: 'owner' })).toBe(false);
    expect(canAppeal({ status: 'in_review', rejectedBy: null })).toBe(false);
  });

  it('é "simulado" o que a Alfred diz: o provedor falso e também a Kling ou o Veo falsos de rede (conectores falsos), nunca o de verdade', () => {
    expect(isSimulated(creativeView({ provider: 'fake', simulated: true }))).toBe(true);
    // o `fake-video` fala o protocolo da Kling: o provedor é `kling`, e o vídeo continua sendo de mentira
    expect(isSimulated(creativeView({ provider: 'kling', simulated: true }))).toBe(true);
    expect(isSimulated(creativeView({ provider: 'veo', simulated: true }))).toBe(true);
    expect(isSimulated(creativeView({ provider: 'kling', simulated: false }))).toBe(false);
    expect(isSimulated(creativeView({ provider: 'veo', simulated: false }))).toBe(false);
  });
});

describe('as checagens e a matriz', () => {
  it('conta o que passou, reprovou e não foi verificado', () => {
    const checks = creativeView().checks.map((check, i) =>
      i === 0
        ? { ...check, result: 'fail' as const }
        : i < 3
          ? { ...check, result: 'unknown' as const }
          : check,
    );
    expect(checksSummary(checks)).toEqual({ pass: 8, fail: 1, unknown: 2, total: 11 });
    expect(checksSummary([])).toEqual({ pass: 0, fail: 0, unknown: 0, total: 0 });
  });

  it('conceitos nas linhas (c2 antes de c10), ganchos nas colunas, e os vídeos de cada gancho do v1 em diante', () => {
    const items = [
      creativeView({ conceptId: 'c10', hookId: 'h1' }),
      creativeView({ conceptId: 'c2', hookId: 'h3' }),
      creativeView({ conceptId: 'c2', hookId: 'h1', variant: 2, provider: 'veo' }),
      creativeView({ conceptId: 'c2', hookId: 'h1', variant: 1, provider: 'kling' }),
      creativeView({ conceptId: 'c2', hookId: 'h2' }),
    ];
    const matrix = buildMatrix(items);
    expect(matrix.hooks).toEqual(['h1', 'h2', 'h3']);
    expect(matrix.rows.map((row) => row.conceptId)).toEqual(['c2', 'c10']);
    const cell = matrix.rows[0]?.cells.h1 ?? [];
    expect(cell.map((video) => `${video.provider}:v${video.variant}`)).toEqual([
      'kling:v1',
      'veo:v2',
    ]);
    expect(matrix.rows[1]?.cells.h2).toBeUndefined();
  });

  it('sem vídeo nenhum não há matriz', () => {
    expect(buildMatrix([])).toEqual({ hooks: [], rows: [] });
  });

  it('o ângulo traz o que o conceito testa depois de " - tests:"', () => {
    expect(splitAngle('Antes e depois - tests: o contraste vende')).toEqual({
      name: 'Antes e depois',
      tests: 'o contraste vende',
    });
    expect(splitAngle('Só o ângulo')).toEqual({ name: 'Só o ângulo', tests: null });
    expect(splitAngle('Ângulo - tests:   ')).toEqual({ name: 'Ângulo', tests: null });
  });
});

describe('os grupos de estado', () => {
  it('onze estados em cinco grupos que o dono entende', () => {
    const groups = countGroups(
      counts({
        planned: 1,
        requested: 2,
        generating: 3,
        generated: 4,
        checked: 5,
        in_review: 6,
        approved: 7,
        rejected: 8,
        failed: 9,
        denied: 10,
        cancelled: 11,
      }),
    );
    expect(groups).toEqual({
      inProduction: 15,
      inReview: 6,
      approved: 7,
      rejected: 8,
      notDelivered: 30,
    });
  });

  it('descreve só o que não é zero, com singular e plural', () => {
    expect(describeCounts(countGroups(counts()))).toBe('Nenhum vídeo ainda');
    expect(describeCounts(countGroups(counts({ approved: 1, rejected: 1 })))).toBe(
      '1 aprovado · 1 rejeitado',
    );
    expect(
      describeCounts(countGroups(counts({ in_review: 6, requested: 4, approved: 2, failed: 1 }))),
    ).toBe('6 na sua revisão · 4 em produção · 2 aprovados · 1 não saíram');
  });
});

describe('a estimativa da rodada', () => {
  it('preço por segundo × a menor e a maior duração × os vídeos, em centavos para cima (INV-010)', () => {
    const options = creativesOptions(); // 5 × 3 = 15 vídeos; Kling 84.000 micros/s, 5 ou 10 s
    expect(roundEstimate(options, ['kling'])).toEqual({
      videosPerProvider: 15,
      // 84.000 × 5 × 15 = 6.300.000 micros = US$ 6,30; × 10 = 12.600.000 = US$ 12,60
      minCents: 630,
      maxCents: 1260,
    });
  });

  it('dois provedores somam; o que não existe ou não foi escolhido não conta', () => {
    const options = creativesOptions();
    const both = roundEstimate(options, ['kling', 'veo']);
    // Veo: 400.000 × 4 × 15 = 24.000.000 (US$ 24,00); × 8 = 48.000.000 (US$ 48,00)
    expect(both.minCents).toBe(630 + 2400);
    expect(both.maxCents).toBe(1260 + 4800);
    expect(roundEstimate(options, [])).toMatchObject({ minCents: 0, maxCents: 0 });
    expect(roundEstimate(options, ['fake'])).toMatchObject({ minCents: 0, maxCents: 0 });
  });

  it('arredonda para CIMA: a conta nunca fica abaixo do que pode dar', () => {
    const options = creativesOptions({
      concepts: 2,
      hooksPerConcept: 3,
      providers: [
        {
          id: 'kling',
          commercialUseOk: true,
          verified: true,
          pricePerSecondUsdMicros: 1,
          allowedSeconds: [5],
        },
      ],
    });
    // 1 micro × 5 s × 6 vídeos = 30 micros: menos de um centavo, mas nunca "zero".
    expect(roundEstimate(options, ['kling'])).toMatchObject({ minCents: 1, maxCents: 1 });
  });
});

describe('o resto', () => {
  it('a rodada em palavras, e o passo que ninguém conhece não esconde nada', () => {
    expect(runStepText('approve_round')).toBe('Esperando a sua aprovação da rodada');
    expect(runStepText('produce')).toBe('Os vídeos estão sendo gerados');
    expect(runStepText('review')).toBe('Esperando a sua revisão');
    expect(runStepText('passo_novo')).toBe('passo_novo');
    expect(runStepText(null)).toBe('Rodada em andamento');
  });

  it('a duração do arquivo em segundos inteiros', () => {
    expect(durationText(9_600)).toBe('10 s');
    expect(durationText(10_000)).toBe('10 s');
  });
});
