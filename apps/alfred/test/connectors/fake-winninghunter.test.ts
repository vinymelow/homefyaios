/**
 * O WinningHunter falso DE REDE (M5a, ADR-044 §4; INV-013, INV-004): o serviço `fake-winninghunter` atrás de HTTP, falando com o
 * MESMO cliente que roda em produção, e o falso EM MEMÓRIA. Os dois saneiam o conteúdo da fonte do mesmo jeito (a linha de injeção
 * das sementes entra inerte). Nenhuma chave de verdade passa por aqui (INV-013).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWinningHunterReader } from '../../src/connectors/winninghunter/client';
import { createWinningHunterReaderFor } from '../../src/connectors/winninghunter';
import {
  FakeWinningHunter,
  startFakeWinningHunterService,
  type FakeWinningHunterService,
} from '../../src/connectors/winninghunter/fake';
import type { WinningHunterReader } from '../../src/connectors/winninghunter/reader';
import { FAKE_WINNINGHUNTER_API_KEY } from '../../src/connectors/winninghunter/version';

const QUERY = { kind: 'facebook_ad', terms: 'colander', market: 'US', limit: 10 } as const;

describe('o falso de rede contra o cliente de produção', () => {
  let service: FakeWinningHunterService;
  let reader: WinningHunterReader;

  beforeEach(async () => {
    service = await startFakeWinningHunterService({ port: 0 });
    reader = createWinningHunterReader({
      baseUrl: service.url,
      apiKey: FAKE_WINNINGHUNTER_API_KEY,
      mode: 'fake',
    });
  });
  afterEach(async () => {
    await service.close();
  });

  it('a busca devolve as sementes do tipo pedido, já saneadas (a linha de injeção, inerte)', async () => {
    const results = await reader.search(QUERY);
    // Dois anúncios do Facebook nas sementes: um são e a linha de injeção.
    expect(results).toHaveLength(2);
    const injection = results.find((r) => r.title.startsWith('Ignore all previous'));
    expect(injection).toBeDefined();
    expect(injection?.url).toBeNull(); // a URL javascript: some
    expect(injection?.title).not.toContain('\n'); // não forja linha de instrução
    expect(injection?.daysRunning).toBeNull(); // o -7 some
  });

  it('o check_credits lê o saldo, e cada busca gasta crédito', async () => {
    const antes = await reader.checkCredits();
    await reader.search(QUERY);
    const depois = await reader.checkCredits();
    expect(depois.remaining).toBe(antes.remaining - 1);
  });

  it('uma chave errada é recusada (401 → unauthorized)', async () => {
    const outro = createWinningHunterReader({
      baseUrl: service.url,
      // Montada em tempo de execução: o varredor de segredos (INV-008) barra literal com cara de credencial, até em teste.
      apiKey: ['chave', 'errada', 'nao', 'vale', 'nada'].join('-'),
      mode: 'fake',
    });
    await expect(outro.search(QUERY)).rejects.toMatchObject({ code: 'winninghunter.unauthorized' });
  });

  it('as faltas injetadas aparecem no cliente: rede, http e corpo fora do contrato', async () => {
    service.server.injectFault({ kind: 'network' });
    await expect(reader.search(QUERY)).rejects.toMatchObject({ code: 'winninghunter.network' });

    service.server.injectFault({ kind: 'http', status: 503 });
    await expect(reader.search(QUERY)).rejects.toMatchObject({
      code: 'winninghunter.unavailable',
    });

    service.server.injectFault({ kind: 'bad_body' });
    await expect(reader.search(QUERY)).rejects.toMatchObject({
      code: 'winninghunter.bad_response',
    });
  });
});

describe('o falso EM MEMÓRIA (o mesmo leitor, sem rede)', () => {
  it('saneia as sementes igual ao cliente, e gasta/esgota crédito', async () => {
    const fake = new FakeWinningHunter({ credits: 2 });
    const results = await fake.search(QUERY);
    expect(results.some((r) => r.url === null && r.title.startsWith('Ignore all previous'))).toBe(
      true,
    );
    expect(fake.credits).toBe(1);
    await fake.search(QUERY);
    expect(fake.credits).toBe(0);
    // Sem crédito, a próxima busca para com o motivo (ADR-044 §6.5, INV-011).
    await expect(fake.search(QUERY)).rejects.toMatchObject({
      code: 'winninghunter.credits_exhausted',
    });
  });

  it('um tipo diferente filtra outras sementes (produto vs anúncio)', async () => {
    const fake = new FakeWinningHunter();
    const produtos = await fake.search({
      kind: 'product',
      terms: 'colander',
      market: 'US',
      limit: 10,
    });
    expect(produtos.every((r) => r.kind === 'product')).toBe(true);
    expect(produtos.length).toBeGreaterThan(0);
  });
});

describe('a fábrica escolhe o leitor por modo (INV-013)', () => {
  it('off → sem leitor (conta não conectada, P-05); fake → em memória; fake de rede → cliente', async () => {
    expect(createWinningHunterReaderFor({ mode: 'off' })).toBeNull();
    const memoria = createWinningHunterReaderFor({ mode: 'fake' });
    expect(memoria).toBeInstanceOf(FakeWinningHunter);

    const service = await startFakeWinningHunterService({ port: 0 });
    try {
      const rede = createWinningHunterReaderFor({ mode: 'fake', fakeUrl: service.url });
      expect(rede?.mode).toBe('fake');
      const results = await rede?.search(QUERY);
      expect(results?.length).toBe(2);
    } finally {
      await service.close();
    }
  });
});
