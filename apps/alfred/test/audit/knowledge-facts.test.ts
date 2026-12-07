/**
 * O que os arquivos do dono dizem, em dados. Os arquivos do repositório nascem com TODO e linhas de EXEMPLO: isso precisa
 * ser lido como "não definido" (sem fornecedor medido ninguém promete prazo; sem garantia ativa a palavra é proibida; oferta
 * EXAMPLE não está ativa). Este é o registro de que as pendências do dono estão mesmo bloqueando o que devem bloquear.
 */
import { describe, expect, it } from 'vitest';
import {
  christmasCutoff,
  deliveryLine,
  parseActiveOffers,
  parseReturnsWindow,
  parseSuppliers,
  readPolicyFacts,
  slowestDeliveryDays,
  statusOf,
  subtractBusinessDays,
  type SupplierRange,
} from '../../src/audit/knowledge-facts';

const CN: SupplierRange = {
  id: 'CN-02',
  name: 'Fornecedor Real',
  shipsFrom: 'China',
  processingMin: 1,
  processingMax: 3,
  transitMin: 8,
  transitMax: 15,
};

describe('os arquivos do repositório: o que o dono definiu e o que ainda é pendência', () => {
  const facts = readPolicyFacts(new Date('2026-10-12T15:00:00Z'));

  it('devolução de 30 dias publicada (G-237); sem fornecedor medido, sem garantia ativa e sem oferta ativa', () => {
    expect(facts).toEqual({
      guaranteeActive: false,
      returnsDefined: true,
      returnsWindowDays: 30,
      suppliers: [],
      activeOffers: [],
    });
  });
});

describe('statusOf', () => {
  it('lê o STATUS do arquivo e ignora o modelo de preenchimento dentro de bloco de código', () => {
    expect(statusOf('# x\nSTATUS: TODO(owner) — preencha\n```\nSTATUS: ACTIVE\n```')).toBe('TODO');
    expect(statusOf('# x\n```\nSTATUS: ACTIVE\n```\nSTATUS: ACTIVE\n')).toBe('ACTIVE');
    expect(statusOf('# x\n```\nSTATUS: ACTIVE\n```')).toBeNull(); // só o modelo: o arquivo não declara estado
    expect(statusOf('sem status')).toBeNull();
  });
});

describe('parseSuppliers', () => {
  const TABLE = [
    '| Supplier id | Name | Ships from | Processing (business days) min-max | Transit to US (business days) min-max | Carrier |',
    '| --- | --- | --- | --- | --- | --- |',
    '| CN-01 | EXAMPLE supplier | China | 1-3 | 8-15 | ePacket |',
    '| CN-02 | Fornecedor Real | China | 1-3 | 8-15 | YunExpress |',
    '| US-02 | Depósito Real | US | 1–2 | 3–6 | USPS |',
    '| XX-01 | Sem faixa | China | TODO | TODO | ? |',
    '| TODO-1 | TODO supplier | US | 1-2 | 3-4 | ? |',
  ].join('\n');

  it('lê só as linhas reais: cabeçalho, separador, EXEMPLO, TODO e linhas sem as duas faixas ficam de fora', () => {
    expect(parseSuppliers(TABLE)).toEqual([
      CN,
      {
        id: 'US-02',
        name: 'Depósito Real',
        shipsFrom: 'US',
        processingMin: 1,
        processingMax: 2,
        transitMin: 3,
        transitMax: 6,
      },
    ]);
    expect(parseSuppliers('sem tabela')).toEqual([]);
  });

  it('a linha de prazo é a faixa mais lenta, em dias úteis', () => {
    expect(deliveryLine(CN)).toBe('Ships in 1-3 business days; delivery in 9-18 business days.');
    expect(slowestDeliveryDays(CN)).toBe(18);
  });
});

describe('parseActiveOffers', () => {
  const YAML = `
offers:
  - { id: A, status: ACTIVE, label: "Oferta A", starts: "2026-10-08T00:00:00-06:00", ends: "2026-10-31T23:59:59-06:00", urgency_allowed: ["ends Oct 31"] }
  - { id: B, status: EXAMPLE, label: "Exemplo", starts: "2026-10-01T00:00:00-06:00", ends: null }
  - { id: C, status: ACTIVE, label: "Sem fim", starts: "2026-10-01T00:00:00-06:00", ends: null }
  - { id: D, status: ACTIVE, label: "Futura", starts: "2026-11-27T00:00:00-07:00", ends: null }
  - { id: E, status: ACTIVE, label: "Vencida", starts: "2026-09-01T00:00:00-06:00", ends: "2026-09-30T00:00:00-06:00" }
  - { id: F, status: ACTIVE, label: "Data TODO", starts: TODO, ends: TODO }
  - { status: ACTIVE, label: "Sem id" }
`;

  it('só ACTIVE e dentro da janela: EXAMPLE, futura e vencida não valem; data TODO vale como sem limite', () => {
    const offers = parseActiveOffers(YAML, new Date('2026-10-12T15:00:00Z'));
    expect(offers.map((o) => o.id)).toEqual(['A', 'C', 'F']);
    expect(offers[0]).toMatchObject({ label: 'Oferta A', urgencyAllowed: ['ends Oct 31'] });
    expect(offers[0]?.endsAt?.toISOString()).toBe('2026-11-01T05:59:59.000Z');
    expect(offers[1]?.endsAt).toBeNull();
    expect(offers[2]).toMatchObject({ startsAt: null, endsAt: null, urgencyAllowed: [] });
  });

  it('arquivo vazio ou sem a lista de ofertas', () => {
    expect(parseActiveOffers('', new Date())).toEqual([]);
    expect(parseActiveOffers('offers: []', new Date())).toEqual([]);
  });
});

describe('parseReturnsWindow', () => {
  it('lê a janela de devolução do resumo preenchido', () => {
    expect(parseReturnsWindow('- Return window: 30 days from delivery')).toBe(30);
    expect(parseReturnsWindow('- Return window: TODO days from delivery')).toBeNull();
  });
});

describe('dias úteis e o limite de Natal (skill delivery-promise-check)', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

  it('subtractBusinessDays pula fim de semana', () => {
    expect(subtractBusinessDays(day('2026-12-24'), 18).toISOString().slice(0, 10)).toBe(
      '2026-11-30',
    );
    expect(subtractBusinessDays(day('2026-12-21'), 1).toISOString().slice(0, 10)).toBe(
      '2026-12-18',
    ); // segunda → sexta
    expect(subtractBusinessDays(day('2026-12-24'), 0).toISOString().slice(0, 10)).toBe(
      '2026-12-24',
    );
  });

  it('o exemplo da skill: 1-3 + 8-15 dias úteis do exterior dá 27/11 (Black Friday)', () => {
    expect(christmasCutoff(CN, 2026)).toMatchObject({ lastOrderDate: '2026-11-27' });
    expect(christmasCutoff(CN, 2026).rule).toContain('18 dias úteis');
  });

  it('fornecedor dos EUA: 17/12 menos o processamento máximo', () => {
    const us: SupplierRange = {
      ...CN,
      id: 'US-02',
      shipsFrom: 'US',
      processingMax: 2,
      transitMax: 6,
    };
    expect(christmasCutoff(us, 2026)).toMatchObject({ lastOrderDate: '2026-12-15' });
    expect(christmasCutoff({ ...us, shipsFrom: 'United States' }, 2026).lastOrderDate).toBe(
      '2026-12-15',
    );
  });
});
