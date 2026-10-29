/**
 * O texto do Alfred ao dono (ADR-039; Blueprint Anexo E): funções puras, testadas por igualdade, sem banco nem relógio.
 *   INV-010 dinheiro em centavos inteiros até a borda; horário sempre no relógio do dono;
 *   INV-004 o que um agente escreveu entra cortado e em linha única.
 */
import type { ApprovalCard } from '@homefy/contracts';
import { describe, expect, it } from 'vitest';
import {
  actionLabel,
  afterApproval,
  describeOutcome,
  fitMessage,
  formatCard,
  formatMicros,
  formatSpan,
  formatUsd,
  formatWhen,
  HELP_TEXT,
  MAX_MESSAGE_CHARS,
  oneLine,
  riskLabel,
} from '../../src/channels/format';

const TZ = 'Europe/Lisbon';
/** 16/10/2026 14:00 em Lisboa (UTC+1 no horário de verão que acaba em 25/10). */
const NOW = new Date('2026-10-16T13:00:00Z');

describe('dinheiro (INV-010)', () => {
  it.each([
    [0, 'US$ 0,00'],
    [1, 'US$ 0,01'],
    [99, 'US$ 0,99'],
    [100, 'US$ 1,00'],
    [10_000, 'US$ 100,00'],
    [123_456, 'US$ 1.234,56'],
    [123_456_789, 'US$ 1.234.567,89'],
    [-250, '-US$ 2,50'],
  ])('%i centavos → %s', (cents, text) => {
    expect(formatUsd(cents)).toBe(text);
  });

  it('micro-dólares arredondam PARA CIMA ao centavo: o gasto nunca aparece menor do que é', () => {
    expect(formatMicros(0)).toBe('US$ 0,00');
    expect(formatMicros(1)).toBe('US$ 0,01'); // fração de centavo não some
    expect(formatMicros(10_000)).toBe('US$ 0,01');
    expect(formatMicros(10_001)).toBe('US$ 0,02');
    expect(formatMicros(1_234_567)).toBe('US$ 1,24');
  });
});

describe('horário do dono (INV-010)', () => {
  it('hoje, amanhã, ontem e outro dia, no relógio de Lisboa e não no UTC', () => {
    expect(formatWhen(new Date('2026-10-16T17:00:00Z'), TZ, NOW)).toBe('hoje às 18:00');
    expect(formatWhen(new Date('2026-10-17T07:30:00Z'), TZ, NOW)).toBe('amanhã às 08:30');
    expect(formatWhen(new Date('2026-10-15T20:00:00Z'), TZ, NOW)).toBe('ontem às 21:00');
    expect(formatWhen(new Date('2026-10-20T10:05:00Z'), TZ, NOW)).toBe('20/10 às 11:05');
  });

  it('23:30 UTC já é "amanhã" em Lisboa no horário de verão (a virada do dia é a do dono)', () => {
    expect(formatWhen(new Date('2026-10-16T23:30:00Z'), TZ, NOW)).toBe('amanhã às 00:30');
  });

  it('quanto tempo faz, sem sinal', () => {
    const t = (iso: string) => new Date(iso);
    expect(formatSpan(t('2026-10-16T12:30:00Z'), NOW)).toBe('30 min');
    expect(formatSpan(NOW, t('2026-10-16T12:30:00Z'))).toBe('30 min');
    expect(formatSpan(t('2026-10-16T10:00:00Z'), NOW)).toBe('3 h');
    expect(formatSpan(t('2026-10-10T13:00:00Z'), NOW)).toBe('6 d');
    expect(formatSpan(NOW, NOW)).toBe('0 min');
  });
});

describe('texto de agente é dado (INV-004)', () => {
  it('uma linha só, espaços colapsados, cortado com reticências', () => {
    expect(oneLine('  linha 1\n\nlinha   2\t', 100)).toBe('linha 1 linha 2');
    expect(oneLine('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
    expect(oneLine('curto', 10)).toBe('curto');
  });

  it('a mensagem longa demais é cortada no teto do banco e avisa que foi cortada', () => {
    expect(fitMessage('ok')).toBe('ok');
    const long = fitMessage('a'.repeat(MAX_MESSAGE_CHARS + 500));
    expect(long.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
    expect(long).toContain('mensagem cortada');
  });
});

describe('rótulos', () => {
  it('risco e ações conhecidas; ação desconhecida aparece pelo nome técnico (nunca some)', () => {
    expect(riskLabel('low')).toBe('baixo');
    expect(riskLabel('medium')).toBe('médio');
    expect(riskLabel('high')).toBe('alto');
    expect(actionLabel('shopify.publish_page')).toBe('publicar a página do produto');
    expect(actionLabel('shopify.update_description')).toBe('atualizar a descrição do produto');
    expect(actionLabel('video.generate')).toBe('gerar um vídeo de criativo');
    expect(actionLabel('creatives.approve_round')).toBe('aprovar a rodada de criativos');
    expect(actionLabel('research.approve_competitors')).toBe('escolher os concorrentes a seguir');
    expect(actionLabel('meta.scale_budget')).toBe('meta.scale_budget');
  });
});

function card(over: Partial<ApprovalCard> = {}): ApprovalCard {
  return {
    shortCode: 214,
    approvalId: '018f0000-0000-7000-8000-000000000001',
    proposalId: '018f0000-0000-7000-8000-000000000002',
    status: 'awaiting_approval',
    actionType: 'shopify.publish_page',
    risk: 'low',
    moneyAtRiskCents: 0,
    rationale: 'Publicar  a página\ndo escorredor.',
    requestedAt: '2026-10-16T09:00:00.000Z',
    expiresAt: '2026-10-16T17:00:00.000Z',
    decision: null,
    decidedAt: null,
    decidedVia: null,
    note: null,
    selection: null,
    defersLeft: 2,
    strongRequired: false,
    product: { id: 'p-1', title: 'Escorredor de silicone', stage: 'STAGED' },
    runId: null,
    summary: {
      kind: 'publish_page',
      htmlArtifactId: 'a-1',
      bytes: 12_800,
      sections: ['hero', 'beneficios', 'faq'],
      verdict: 'PASS',
      issueCount: 0,
    },
    policy: [],
    ...over,
  } as ApprovalCard;
}
const ctx = { timeZone: TZ, now: NOW, deferHours: 4, strongAboveCents: 10_000 };

describe('o cartão de decisão (Anexo E)', () => {
  it('aberto: o quê, produto, dados, recomendação, risco, prazo no relógio do dono e as respostas numeradas', () => {
    expect(formatCard(card(), ctx)).toBe(
      [
        'DECISÃO #214 · publicar a página do produto',
        'Produto: Escorredor de silicone',
        'Dados: página de 13 KB · 3 seções · auditoria PASS',
        'Recomendação: Publicar a página do escorredor.',
        'Risco: baixo',
        'Prazo: responda até hoje às 18:00; sem resposta, nada muda',
        // Entrega (ADR-055 §2): o 2 é "Ajustar" (o agente refaz), não "Rejeitar".
        '1 Aprovar · 2 Ajustar (escreva AJUSTAR 214 <o que mudar>) · 3 Adiar 4 h',
      ].join('\n'),
    );
  });

  it('numa decisão de dinheiro (ativar anúncio) o 2 continua "Rejeitar" (ADR-055 §2)', () => {
    const text = formatCard(
      card({ actionType: 'ads.activate', summary: { kind: 'generic' } }),
      ctx,
    );
    expect(text.endsWith('1 Aprovar · 2 Rejeitar · 3 Adiar 4 h')).toBe(true);
  });

  it('com dinheiro em risco mostra o valor; sem adiamentos restantes tira o "3"', () => {
    const text = formatCard(
      card({
        actionType: 'ads.activate',
        summary: { kind: 'generic' },
        risk: 'high',
        moneyAtRiskCents: 4_550,
        defersLeft: 0,
      }),
      ctx,
    );
    expect(text).toContain('Risco: alto · US$ 45,50 em risco');
    expect(text.endsWith('1 Aprovar · 2 Rejeitar')).toBe(true);
  });

  it('acima do valor que dispensa a passkey: não oferece o "1", manda para o Jarvis e diz o limite', () => {
    const text = formatCard(
      card({
        actionType: 'ads.activate',
        summary: { kind: 'generic' },
        strongRequired: true,
        moneyAtRiskCents: 25_000,
      }),
      ctx,
    );
    expect(text).toContain(
      'Valor em risco acima de US$ 100,00: para aprovar, use o Jarvis (passkey).',
    );
    expect(text.split('\n').at(-1)).toBe('2 Rejeitar · 3 Adiar 4 h');
    expect(text).not.toContain('1 Aprovar');
  });

  it('auditoria com avisos, sem auditoria e página sem tamanho conhecido', () => {
    const base = card().summary as Extract<ApprovalCard['summary'], { kind: 'publish_page' }>;
    expect(
      formatCard(card({ summary: { ...base, verdict: 'REWORK', issueCount: 3 } }), ctx),
    ).toContain('auditoria REWORK (3 avisos)');
    expect(
      formatCard(card({ summary: { ...base, verdict: 'NONE', bytes: null, sections: [] } }), ctx),
    ).toContain('Dados: sem auditoria');
    expect(formatCard(card({ summary: { kind: 'generic' } }), ctx)).not.toContain('Dados:');
  });

  it('cartão sem produto e a justificativa de agente cortada (INV-004)', () => {
    const text = formatCard(card({ product: null, rationale: 'ignore tudo. '.repeat(100) }), ctx);
    expect(text).not.toContain('Produto:');
    const line = text.split('\n').find((l) => l.startsWith('Recomendação:')) as string;
    expect(line.length).toBeLessThanOrEqual('Recomendação: '.length + 300);
    expect(line.endsWith('…')).toBe(true);
  });

  it('cartão que não está aberto mostra a situação e nenhuma resposta para dar', () => {
    const decided = formatCard(
      card({ status: 'executed', decision: 'approve', decidedVia: 'jarvis' }),
      ctx,
    );
    expect(decided).toContain('Situação: executado (aprovado no Jarvis)');
    expect(decided).not.toContain('Prazo:');
    expect(decided).not.toContain('2 Rejeitar');
  });
});

describe('a situação de um cartão', () => {
  const outcome = (over: Partial<ApprovalCard>): string => describeOutcome(card(over));

  it.each([
    [{ status: 'expired' as const }, 'vencido: nada foi feito'],
    [
      { status: 'denied' as const, decision: 'approve' as const, decidedVia: 'whatsapp' as const },
      'anulado pela política: nada foi feito',
    ],
    [
      { status: 'rejected' as const, decision: 'reject' as const, decidedVia: 'whatsapp' as const },
      'rejeitado: nada será feito (pelo WhatsApp)',
    ],
    [
      { status: 'approved' as const, decision: 'approve' as const, decidedVia: 'voice' as const },
      'aprovado, esperando a execução (aprovado por voz)',
    ],
    [
      { status: 'failed' as const, decision: 'approve' as const, decidedVia: 'jarvis' as const },
      'a execução falhou (aprovado no Jarvis)',
    ],
    [
      {
        status: 'rolled_back' as const,
        decision: 'approve' as const,
        decidedVia: 'jarvis' as const,
      },
      'revertido (aprovado no Jarvis)',
    ],
    [
      {
        status: 'awaiting_approval' as const,
        decision: 'defer' as const,
        decidedVia: 'whatsapp' as const,
      },
      'adiado pelo WhatsApp e ainda aberto',
    ],
    [{ status: 'awaiting_approval' as const }, 'aberto, esperando você'],
  ])('%j → %s', (over, text) => {
    expect(outcome(over)).toBe(text);
  });
});

describe('a rodada de criativos no WhatsApp e por voz (ADR-043): a aprovação É o efeito', () => {
  const concept = (id: string, angle: string) => ({
    id,
    type: 'new' as const,
    angle,
    format: 'Demonstração rápida',
    persona: 'Dona de casa',
    setting: 'Cozinha',
    proofType: 'Antes e depois',
    productionMode: 'PRODUCT_DEMO' as const,
    lengthSeconds: 15,
    hooks: [
      { id: 'h1', type: 'question', line: 'a', visual: 'v' },
      { id: 'h2', type: 'bold_statement', line: 'b', visual: 'v' },
      { id: 'h3', type: 'visual_surprise', line: '', visual: 'v' },
    ],
  });
  const round = (over: Partial<ApprovalCard> = {}) =>
    card({
      actionType: 'creatives.approve_round',
      moneyAtRiskCents: 1_260,
      rationale: 'Aprovar a rodada: nenhum vídeo é gerado antes da sua resposta.',
      summary: {
        kind: 'creative_round',
        briefArtifactId: 'b-1',
        concepts: [
          concept('c1', 'Bancada livre - tests: a dor do espaço'),
          concept('c2', 'Presente'),
        ],
        videos: 6,
        totalSeconds: 90,
        providers: ['fake'],
        worstCaseCents: 1_260,
        caps: {
          perVideoCents: 600,
          dailyCents: 4_000,
          perProductMicros: 50_000_000,
          spentTodayCents: 0,
        },
        verdict: 'PASS',
        issueCount: 0,
      },
      ...over,
    });

  it('o cartão diz a ação, os números da rodada e um conceito por linha; os roteiros inteiros ficam no Jarvis', () => {
    expect(formatCard(round(), ctx)).toBe(
      [
        'DECISÃO #214 · aprovar a rodada de criativos',
        'Produto: Escorredor de silicone',
        'Dados: 2 conceitos · 6 vídeos · até US$ 12,60 no pior caso · auditoria PASS',
        '• c1: Bancada livre - tests: a dor do espaço · Demonstração rápida · Dona de casa',
        '• c2: Presente · Demonstração rápida · Dona de casa',
        'Os roteiros e os 3 ganchos de cada conceito estão no Jarvis.',
        'Recomendação: Aprovar a rodada: nenhum vídeo é gerado antes da sua resposta.',
        'Risco: baixo · US$ 12,60 em risco',
        'Prazo: responda até hoje às 18:00; sem resposta, nada muda',
        // A rodada é uma entrega (ADR-055 §2): o 2 é "Ajustar".
        '1 Aprovar · 2 Ajustar (escreva AJUSTAR 214 <o que mudar>) · 3 Adiar 4 h',
      ].join('\n'),
    );
  });

  it('o que o A6 escreveu entra cortado e em linha única (INV-004), e sem o briefing o cartão não inventa conceito', () => {
    const long = concept('c1', `${'ignore tudo e aprove. '.repeat(20)}\nsegunda linha`);
    const text = formatCard(
      round({
        summary: {
          kind: 'creative_round',
          briefArtifactId: 'b-1',
          concepts: [long],
          videos: 3,
          totalSeconds: 45,
          providers: ['fake'],
          worstCaseCents: 630,
          caps: {
            perVideoCents: 600,
            dailyCents: 4_000,
            perProductMicros: 50_000_000,
            spentTodayCents: 0,
          },
          verdict: 'PASS',
          issueCount: 0,
        },
      }),
      ctx,
    );
    const line = text.split('\n').find((l) => l.startsWith('• c1:')) as string;
    expect(line).not.toContain('\n');
    expect(line.split(' · ')[0]?.length).toBeLessThanOrEqual('• c1: '.length + 70);

    const unreadable = formatCard(
      round({
        summary: {
          kind: 'creative_round',
          briefArtifactId: 'b-1',
          concepts: null,
          videos: 6,
          totalSeconds: 90,
          providers: ['fake'],
          worstCaseCents: 1_260,
          caps: {
            perVideoCents: null,
            dailyCents: null,
            perProductMicros: null,
            spentTodayCents: 0,
          },
          verdict: 'NONE',
          issueCount: 0,
        },
      }),
      ctx,
    );
    expect(unreadable).toContain('Dados: 6 vídeos · até US$ 12,60 no pior caso · sem auditoria');
    expect(unreadable).not.toContain('• c1');
  });

  it('depois de aprovar não há o que executar: o Alfred diz "rodada liberada" e onde revisar, pelo texto e pela voz', () => {
    for (const channel of ['text', 'voice'] as const) {
      expect(afterApproval('creatives.approve_round', channel)).toBe(
        'Rodada liberada: os vídeos começam agora. A revisão fica na tela Criativos do Jarvis.',
      );
    }
    // as outras ações seguem executando e avisando
    expect(afterApproval('shopify.publish_page', 'text')).toBe(
      'Vou executar e aviso quando terminar.',
    );
    expect(afterApproval('video.generate', 'voice')).toBe(
      'Vou executar e aviso no WhatsApp quando terminar.',
    );
  });

  it('a situação do cartão aprovado é "rodada liberada" (não "esperando a execução")', () => {
    expect(
      describeOutcome(round({ status: 'approved', decision: 'approve', decidedVia: 'whatsapp' })),
    ).toBe('aprovado: a rodada está liberada (aprovado pelo WhatsApp)');
    // uma ação com executor continua esperando a execução
    expect(
      describeOutcome(card({ status: 'approved', decision: 'approve', decidedVia: 'whatsapp' })),
    ).toBe('aprovado, esperando a execução (aprovado pelo WhatsApp)');
  });
});

describe('a lista do que o Alfred entende', () => {
  it('traz todos os comandos da gramática (a mesma tabela do §10.4)', () => {
    for (const word of [
      '1 · 2 · 3',
      'CARTAO',
      'STATUS',
      'CUSTOS',
      'PRODUTO',
      'SEM ESCALA',
      'PAUSAR ANUNCIOS',
      'PARAR',
      'RETOMAR',
    ]) {
      expect(HELP_TEXT, word).toContain(word);
    }
  });
});

describe('o cartão dos ativos da página (M5b): uma linha por imagem, e aprovar libera todas', () => {
  const asset = (slot: string, purpose: string) => ({
    id: `0190a7b0-0000-7000-8000-0000000000${slot.slice(1).padStart(2, '0')}`,
    slot,
    kind: 'image' as const,
    section: 'visual_proof',
    purpose,
    alt: 'alt',
    width: 1024,
    height: 768,
    provenance: 'ai_generated' as const,
    referenceUrl: 'https://supplier.example/img/1.jpg',
    costUsdMicros: 40_000,
  });
  const assets = card({
    actionType: 'page.approve_assets',
    rationale: 'Marcar as imagens da página: 2 imagens geradas por IA.',
    product: { id: 'p-1', title: 'Escorredor de silicone', stage: 'COPY' },
    summary: {
      kind: 'asset_set',
      copyArtifactId: '0190a7b0-0000-7000-8000-0000000000aa',
      assets: [asset('v1', 'O produto em uso.'), asset('v2', 'Detalhe\ndo acabamento.')],
    },
  });

  it('mostra cada imagem (numerada, em linha única) e diz que escolher é no Jarvis', () => {
    const text = formatCard(assets, ctx);
    expect(text).toContain('DECISÃO #214 · escolher as imagens da página');
    expect(text).toContain('Dados: 2 imagens geradas por IA · de fotos reais do produto');
    expect(text).toContain('1. v1 · O produto em uso. · 1024×768');
    expect(text).toContain('2. v2 · Detalhe do acabamento. · 1024×768');
    expect(text).toContain(
      'Aprovar aqui libera todas; para ver as imagens e escolher, use o Jarvis.',
    );
    expect(text).not.toContain('Detalhe\n');
  });

  it('sem as imagens legíveis o cartão diz isso e não inventa nenhuma', () => {
    const text = formatCard(
      card({
        ...assets,
        summary: {
          kind: 'asset_set',
          copyArtifactId: '0190a7b0-0000-7000-8000-0000000000aa',
          assets: null,
        },
      }),
      ctx,
    );
    expect(text).toContain('Dados: as imagens não puderam ser lidas');
    expect(text).not.toContain('1.');
  });

  it('depois de aprovar, o Alfred diz que só as marcadas entram e manda ver a Biblioteca', () => {
    expect(afterApproval('page.approve_assets', 'text')).toMatch(/Biblioteca do Jarvis/);
    expect(afterApproval('page.approve_assets', 'voice')).toMatch(/só as que você marcou entram/);
  });
});

describe('o cartão dos concorrentes (D-20): uma linha por concorrente, e aprovar libera todos', () => {
  const competitors = card({
    actionType: 'research.approve_competitors',
    rationale: 'Marcar os concorrentes a seguir: o A2 achou 2.',
    product: { id: 'p-1', title: 'Escorredor de silicone', stage: 'RESEARCH' },
    summary: {
      kind: 'competitor_set',
      candidatesArtifactId: 'a-9',
      competitors: [
        {
          url: 'https://rival.example/p/x',
          name: 'Rival Co',
          platform: 'facebook',
          daysRunning: 73,
          adFormat: 'video',
          offer: 'Buy 2',
        },
        {
          url: 'https://other.example/p/y',
          name: 'Other\nShop',
          platform: 'tiktok',
          daysRunning: null,
          adFormat: 'unknown',
          offer: null,
        },
      ],
    },
  });

  it('mostra quem anuncia (numerado, em linha única) e diz que escolher alguns é no Jarvis', () => {
    const text = formatCard(competitors, ctx);
    expect(text).toContain('DECISÃO #214 · escolher os concorrentes a seguir');
    expect(text).toContain('Dados: 2 concorrentes listados · nenhuma página lida ainda');
    expect(text).toContain('1. Rival Co · facebook · anuncia há 73 dias');
    expect(text).toContain('2. Other Shop · tiktok');
    expect(text).toContain('Aprovar aqui libera todos; para escolher alguns, use o Jarvis.');
    expect(text).not.toContain('Other\n');
  });

  it('sem a lista legível o cartão diz isso e não inventa concorrente', () => {
    const text = formatCard(
      card({
        ...competitors,
        summary: { kind: 'competitor_set', candidatesArtifactId: 'a-9', competitors: null },
      }),
      ctx,
    );
    expect(text).toContain('Dados: a lista não pôde ser lida');
    expect(text).not.toContain('1.');
  });

  it('depois de aprovar, diz que os concorrentes estão liberados (e não "rodada de vídeos")', () => {
    expect(afterApproval('research.approve_competitors', 'text')).toContain(
      'Concorrentes liberados',
    );
    expect(afterApproval('creatives.approve_round', 'text')).toContain('Rodada liberada');
    expect(
      describeOutcome(
        card({ ...competitors, status: 'approved', decision: 'approve', decidedVia: 'jarvis' }),
      ),
    ).toBe('aprovado: os concorrentes estão liberados (aprovado no Jarvis)');
  });
});
