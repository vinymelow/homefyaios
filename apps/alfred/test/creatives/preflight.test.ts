/**
 * As conferências de antes de uma rodada (`creatives/preflight.ts`): o que a rota, o orquestrador e o motor `creatives.produce`
 * compartilham, para as três respostas nunca divergirem. As leituras do banco são provadas nos testes do fluxo e da rota; aqui, o
 * que é puro: a licença do provedor e a duração que todos aceitam. Recusar aqui é o padrão seguro (INV-011): sem licença, sem tetos ou
 * sem duração em comum, nada é gerado nem gasto.
 */
import { describe, expect, it } from 'vitest';
import {
  CREATIVE_PLAYBOOK_ID,
  CREATIVE_START_STAGES,
  VIDEO_CAP_KEYS,
  capsMissingMessage,
  commonSeconds,
  providerLicenseProblem,
} from '../../src/creatives/preflight';
import { loadVideoProviders } from '../../src/creatives/video-providers';

const catalog = loadVideoProviders();

describe('licença do provedor (P3)', () => {
  it('os dois de verdade nascem sem a licença comercial confirmada; o falso (só com conectores falsos) pode', () => {
    expect(providerLicenseProblem(catalog, 'kling')).toBe(
      'O provedor kling ainda não tem o uso comercial confirmado por você (pendência P3): nada foi gerado.',
    );
    expect(providerLicenseProblem(catalog, 'veo')).toMatch(/O provedor veo ainda não tem/);
    expect(providerLicenseProblem(catalog, 'fake')).toBeNull();
  });
});

describe('duração em comum (o bake-off pede o mesmo roteiro aos dois)', () => {
  it('um provedor: todas as durações que ele aceita; Kling e Veo juntos: nenhuma (5 ou 10 contra 4, 6 ou 8)', () => {
    expect(commonSeconds(catalog, ['kling'])).toEqual([5, 10]);
    expect(commonSeconds(catalog, ['veo'])).toEqual([4, 6, 8]);
    expect(commonSeconds(catalog, ['kling', 'veo'])).toEqual([]);
    expect(commonSeconds(catalog, [])).toEqual([]);
  });

  it('o falso aceita 5 a 30 s: com o Kling sobram 5 e 10, com o Veo, 6 e 8', () => {
    expect(commonSeconds(catalog, ['fake', 'kling'])).toEqual([5, 10]);
    expect(commonSeconds(catalog, ['veo', 'fake'])).toEqual([6, 8]);
  });
});

describe('os três tetos que autorizam o gasto com vídeo', () => {
  it('são os de POL-LIMITS-001 e a frase os nomeia como o dono os conhece', () => {
    expect(VIDEO_CAP_KEYS.map((c) => c.key)).toEqual([
      'ai.video_max_cents',
      'ai.daily_cap_cents',
      'ai.cost_per_product_cap_micros',
    ]);
    expect(capsMissingMessage(['o teto por vídeo'])).toBe(
      'Defina o teto por vídeo antes de gerar vídeos (painel de tetos, com a passkey). Sem os três tetos nada é gerado nem gasto.',
    );
  });
});

describe('quando uma rodada pode começar', () => {
  it('só com a página no ar, ou depois de uma rodada que terminou sem aprovados o bastante (G-108)', () => {
    expect([...CREATIVE_START_STAGES]).toEqual(['PUBLISHED', 'AD_TEST_READY', 'CREATIVE_REVIEW']);
    expect(CREATIVE_PLAYBOOK_ID).toBe('PLB-CREATIVE-001');
  });
});
