/**
 * O X5 diante do provedor e do armazenamento que falham (T-506; ADR-041 pontos 4 a 6; RECONCILIATION G-113; INV-004, INV-010, INV-011).
 * O que se prova, fase por fase:
 *  - ENVIO: nunca se paga duas vezes por dúvida. Onde o provedor sabe procurar pela referência, a retomada adota o job; onde não sabe,
 *    o vídeo termina `submission_unknown` e o Alfred NÃO reenvia;
 *  - CONSULTA: o provedor que diz que falhou não cobra; o prazo vence; o que é infraestrutura sobe e a fila tenta de novo;
 *  - GUARDA: o custo entra no livro assim que o provedor diz que terminou, ANTES do download, e um erro depois disso não o apaga nem o
 *    repete. Arquivo ruim, grande demais ou armazenamento que recusa terminam o vídeo `failed`, com o custo contado.
 * Tudo o que o provedor devolve é dado não confiável (INV-004): nenhuma frase para o dono repete o que veio dele.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MediaStoreError } from '../../src/connectors/storage/errors';
import { VideoProviderError } from '../../src/connectors/video/errors';
import {
  COST_MICROS,
  createX5Bench,
  FAST,
  LENGTH_S,
  mediaRefused,
  providerError,
  wrapMedia,
  wrapProvider,
  type X5Bench,
} from './x5-support';

let t: X5Bench;
beforeEach(async () => {
  t = await createX5Bench();
});
afterEach(async () => {
  await t.close();
});

describe('o envio: nunca pagar duas vezes por dúvida (G-113)', () => {
  it('o provedor recusa o pedido (4xx): nada foi aceito nem cobrado, e o dono lê o que aconteceu', async () => {
    t.server.configure({ failNextSubmits: [{ status: 400, times: 1 }] });
    const s = await t.allowed();
    const creative = await t.expectFailed(s, await t.x5.run(s.proposalId), 'submit_refused');
    expect(creative.failure_message).toMatch(/recusou o pedido; nada foi cobrado/);
    await t.expectNothingSpent(s);
  });

  it('a chave de acesso recusada (401) manda o dono conferir a chave no executor', async () => {
    t.server.configure({ failNextSubmits: [{ status: 401, times: 1 }] });
    const s = await t.allowed();
    const creative = await t.expectFailed(s, await t.x5.run(s.proposalId), 'submit_refused');
    expect(creative.failure_message).toMatch(/recusou a chave de acesso do Alfred/);
    await t.expectNothingSpent(s);
  });

  it('o provedor fora do ar no envio (503), sem o pedido: a passada falha por infraestrutura e a seguinte envia UMA vez', async () => {
    t.server.configure({ failNextSubmits: [{ status: 503, times: 1 }] });
    const s = await t.allowed();
    await expect(t.x5.run(s.proposalId)).rejects.toBeInstanceOf(VideoProviderError);
    // O estado ficou gravado ANTES do envio: o vídeo está "enviando", e nada foi aceito.
    expect(await t.creative(s.creativeId)).toMatchObject({
      status: 'generating',
      provider_state: 'submitting',
    });
    expect((await t.creative(s.creativeId)).submit_started_at).not.toBeNull();
    expect(t.server.counts().accepted).toBe(0);

    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(t.server.counts()).toMatchObject({ accepted: 1, chargedSeconds: LENGTH_S });
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('a resposta do envio se perde mas o provedor guardou o pedido: a mesma passada o ACHA pela referência e adota o job', async () => {
    t.server.configure({ lostSubmitResponses: 1 });
    const s = await t.allowed();
    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(t.server.counts().accepted).toBe(1);
    const creative = await t.creative(s.creativeId);
    expect(creative).toMatchObject({ status: 'generating', provider_state: 'submitted' });
    expect(creative.provider_job_id).toBe(t.server.jobs()[0]?.id);
    expect((await t.action(s.proposalId))?.response).toMatchObject({ submit: { adopted: true } });
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o processo cai entre o aceite do provedor e o registro do job: a retomada procura pela referência e adota', async () => {
    const s = await t.allowed();
    const crashing = wrapProvider(t.provider, {
      submit: async (job) => {
        await t.provider.submit(job); // o provedor aceitou (e cobrou)...
        throw new Error('o processo caiu'); // ...e o Alfred não chegou a gravar o id do job
      },
    });
    await expect(t.executor({ provider: crashing }).run(s.proposalId)).rejects.toThrow(
      'o processo caiu',
    );
    expect(await t.creative(s.creativeId)).toMatchObject({
      status: 'generating',
      provider_state: 'submitting',
      provider_job_id: null,
    });

    // A passada seguinte (outro processo) NÃO reenvia: procura o pedido pela referência.
    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(t.server.counts().accepted).toBe(1);
    expect((await t.creative(s.creativeId)).provider_job_id).toBe(t.server.jobs()[0]?.id);
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o provedor que não sabe procurar e perdeu a resposta: `submission_unknown`, SEM reenviar e sem lançar custo', async () => {
    t.server.configure({ lostSubmitResponses: 1 });
    const s = await t.allowed();
    const blind = wrapProvider(t.provider, { canLookup: false });
    const outcome = await t.executor({ provider: blind }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'submission_unknown');
    expect(creative.failure_message).toMatch(/não reenviei/);
    expect(creative.failure_message).toMatch(/painel do provedor/);
    // O provedor aceitou UM pedido (e cobrou); o Alfred não mandou o segundo e não lançou custo que não conhece.
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(0);
  });

  it('o processo cai depois do aceite e a retomada não sabe procurar: `submission_unknown`, e o pedido não sai de novo', async () => {
    const s = await t.allowed();
    const crashing = wrapProvider(t.provider, {
      canLookup: false,
      submit: async (job) => {
        await t.provider.submit(job);
        throw new Error('o processo caiu');
      },
    });
    await expect(t.executor({ provider: crashing }).run(s.proposalId)).rejects.toThrow(
      'o processo caiu',
    );
    const blind = wrapProvider(t.provider, { canLookup: false });
    const outcome = await t.executor({ provider: blind }).run(s.proposalId);
    await t.expectFailed(s, outcome, 'submission_unknown');
    expect(t.server.counts().accepted).toBe(1);
  });

  it('o provedor recusa por referência repetida mas o pedido existe: adota o job, em vez de dar o pedido por perdido', async () => {
    const s = await t.allowed();
    const first = await t.provider.submit({
      clientRef: s.clientRef,
      prompt: 'um pedido que já chegou',
      negativePrompt: null,
      seconds: LENGTH_S,
      aspect: '9:16',
      images: [],
    });
    // Como se o primeiro envio tivesse chegado e o Alfred não soubesse: o segundo é recusado por referência repetida (4xx).
    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(t.server.counts().accepted).toBe(1);
    expect((await t.creative(s.creativeId)).provider_job_id).toBe(first.providerJobId);
  });
});

describe('a consulta: o que falha, o que vence e o que tenta de novo', () => {
  it('o provedor diz que a geração falhou: nada é cobrado, e o vídeo termina com o estado do provedor `failed`', async () => {
    t.server.configure({ nextDefects: ['provider_failed'] });
    const s = await t.allowed();
    const outcome = await t.finish(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'generation_failed');
    expect(creative.provider_state).toBe('failed');
    expect(t.server.counts()).toMatchObject({ accepted: 1, chargedSeconds: 0, failedJobs: 1 });
    expect(await t.costs(s.creativeId)).toHaveLength(0);
    expect(t.media.putCount).toBe(0);
  });

  it('o prazo vence (`X5_MAX_WAIT_MINUTES`): encerra sem custo no livro e manda conferir o painel', async () => {
    const s = await t.allowed();
    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    await t.rig.db.admin.query(
      `UPDATE creatives SET submitted_at = now() - interval '2 hours' WHERE id = $1`,
      [s.creativeId],
    );
    const creative = await t.expectFailed(s, await t.x5.run(s.proposalId), 'generation_timeout');
    expect(creative.failure_message).toMatch(/não terminou em 30 min/);
    expect(creative.failure_message).toMatch(/cobrado mesmo assim/);
    expect(await t.costs(s.creativeId)).toHaveLength(0);
  });

  it('a chave recusada ao consultar (401): encerra e diz que o pedido pode ter sido cobrado', async () => {
    const s = await t.allowed();
    const denied = wrapProvider(t.provider, {
      poll: () => Promise.reject(providerError('unauthorized')),
    });
    expect(await t.executor({ provider: denied }).run(s.proposalId)).toMatchObject({
      kind: 'waiting',
    });
    const outcome = await t.executor({ provider: denied }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'provider_unavailable');
    expect(creative.failure_message).toMatch(/pode ter sido cobrado/);
  });

  it('o provedor não reconhece mais o job: encerra mandando conferir o painel antes de pedir de novo', async () => {
    const s = await t.allowed();
    const lost = wrapProvider(t.provider, {
      poll: () => Promise.reject(providerError('rejected')),
    });
    await t.executor({ provider: lost }).run(s.proposalId);
    const outcome = await t.executor({ provider: lost }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'generation_failed');
    expect(creative.failure_message).toMatch(/não reconhece mais este pedido/);
  });

  it('o provedor indisponível na consulta é infraestrutura: a passada falha, a seguinte consulta de novo, e o custo entra UMA vez', async () => {
    const s = await t.allowed();
    let outages = 2;
    const flaky = wrapProvider(t.provider, {
      poll: (id) =>
        outages-- > 0 ? Promise.reject(providerError('unavailable')) : t.provider.poll(id),
    });
    const x5 = t.executor({ provider: flaky });
    expect(await x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    await expect(x5.run(s.proposalId)).rejects.toBeInstanceOf(VideoProviderError);
    await expect(x5.run(s.proposalId)).rejects.toBeInstanceOf(VideoProviderError);
    expect(await t.finish(s.proposalId, x5)).toMatchObject({ kind: 'succeeded' });
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(t.server.counts().accepted).toBe(1);
  });
});

describe('a guarda: o custo já está no livro e um erro depois dele não o apaga nem o repete', () => {
  /** Leva o vídeo até o provedor dizer que terminou, com a falha de guarda que o teste programa, e devolve o desfecho. */
  async function failAfterSuccess(
    executorOptions: Parameters<X5Bench['executor']>[0],
    seedOptions: Parameters<X5Bench['allowed']>[0] = {},
  ) {
    const s = await t.allowed(seedOptions);
    const outcome = await t.finish(s.proposalId, t.executor(executorOptions));
    return { s, outcome };
  }

  it('o arquivo não é um MP4: `not_mp4`, com o custo contado e nada guardado', async () => {
    t.server.configure({ nextDefects: ['not_mp4'] });
    const { s, outcome } = await failAfterSuccess({});
    const creative = await t.expectFailed(s, outcome, 'not_mp4');
    expect(creative.failure_message).toMatch(/O custo já foi contado/);
    expect(creative.cost).toBe(COST_MICROS);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(t.media.keys()).toEqual([]);
  });

  it('o arquivo vem truncado: `not_mp4`, com a frase do problema e o custo contado', async () => {
    const truncated = wrapProvider(t.provider, {
      fetch: async (id, limits) => {
        const asset = await t.provider.fetch(id, limits);
        return { ...asset, bytes: asset.bytes.slice(0, 40) };
      },
    });
    const { s, outcome } = await failAfterSuccess({ provider: truncated });
    const creative = await t.expectFailed(s, outcome, 'not_mp4');
    expect(creative.failure_message).toMatch(/O arquivo que o provedor entregou não serve/);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(t.media.keys()).toEqual([]);
  });

  it('o arquivo passa do tamanho máximo: `too_large`, com o custo contado', async () => {
    const { s, outcome } = await failAfterSuccess({ settings: { ...FAST, maxVideoBytes: 100 } });
    const creative = await t.expectFailed(s, outcome, 'too_large');
    expect(creative.failure_message).toMatch(/tamanho máximo aceito/);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o endereço do vídeo não é permitido: `fetch_failed`, sem repetir o endereço que o provedor mandou', async () => {
    const hostile = wrapProvider(t.provider, {
      fetch: () => Promise.reject(providerError('bad_destination')),
    });
    const { s, outcome } = await failAfterSuccess({ provider: hostile });
    const creative = await t.expectFailed(s, outcome, 'fetch_failed');
    expect(creative.failure_message).toMatch(/não é um endereço permitido/);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o download é recusado pelo provedor (4xx): `fetch_failed`, com o custo contado', async () => {
    const refused = wrapProvider(t.provider, {
      fetch: () => Promise.reject(providerError('rejected')),
    });
    const { s, outcome } = await failAfterSuccess({ provider: refused });
    const creative = await t.expectFailed(s, outcome, 'fetch_failed');
    expect(creative.failure_message).toMatch(/Não consegui baixar o vídeo/);
  });

  it('o download devolve algo que não é vídeo: `not_mp4`', async () => {
    const notVideo = wrapProvider(t.provider, {
      fetch: () => Promise.reject(providerError('not_a_video')),
    });
    const { s, outcome } = await failAfterSuccess({ provider: notVideo });
    await t.expectFailed(s, outcome, 'not_mp4');
  });

  it('a rede cai no download: a passada falha, a seguinte baixa, e o custo continua UMA vez no livro', async () => {
    const s = await t.allowed();
    let outages = 1;
    const flaky = wrapProvider(t.provider, {
      fetch: (id, limits) =>
        outages-- > 0 ? Promise.reject(providerError('network')) : t.provider.fetch(id, limits),
    });
    const x5 = t.executor({ provider: flaky });
    expect(await x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' }); // envia
    expect(await x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' }); // consulta: ainda não
    await expect(x5.run(s.proposalId)).rejects.toBeInstanceOf(VideoProviderError); // pronto, mas o download cai
    // O provedor disse que terminou: o custo já está no livro, e o vídeo segue em geração, com a retomada de onde parou.
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(await t.creative(s.creativeId)).toMatchObject({
      status: 'generating',
      provider_state: 'succeeded',
      cost: COST_MICROS,
    });
    expect(await x5.run(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(t.media.putCount).toBe(1);
  });

  it('o armazenamento fora do ar (503): a passada falha, a seguinte guarda, e há UM objeto e UM custo', async () => {
    const s = await t.allowed();
    t.media.failNextPuts = 1;
    const outcome = await t.finish(s.proposalId).catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(MediaStoreError);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(t.media.keys()).toEqual([]);
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(t.media.keys()).toHaveLength(1);
    expect(t.media.putCount).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(t.server.counts().accepted).toBe(1);
  });

  it('o armazenamento recusa a chave de escrita (403): `store_failed`, com o custo contado', async () => {
    const refusing = wrapMedia(t.media, {
      put: () => Promise.reject(mediaRefused('unauthorized')),
    });
    const { s, outcome } = await failAfterSuccess({ media: refusing });
    const creative = await t.expectFailed(s, outcome, 'store_failed');
    expect(creative.failure_message).toMatch(/armazenamento recusou o vídeo/);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o armazenamento guardou o arquivo incompleto: `store_failed`, e o vídeo não é aproveitado', async () => {
    const lying = wrapMedia(t.media, {
      head: async (key) => {
        const head = await t.media.head(key);
        return head && { ...head, bytes: head.bytes - 1 };
      },
    });
    const { s, outcome } = await failAfterSuccess({ media: lying });
    const creative = await t.expectFailed(s, outcome, 'store_failed');
    expect(creative.failure_message).toMatch(/guardou o arquivo incompleto/);
    expect((await t.creative(s.creativeId)).media_uri).toBeNull();
  });

  it('sem armazenamento configurado: `store_failed`, com o custo contado (nada se perde em silêncio)', async () => {
    const { s, outcome } = await failAfterSuccess({ media: null });
    const creative = await t.expectFailed(s, outcome, 'store_failed');
    expect(creative.failure_message).toMatch(/não tem armazenamento configurado/);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o vídeo que falha depois do custo no livro continua contando no teto do dia: dinheiro gasto é dinheiro gasto', async () => {
    t.server.configure({ nextDefects: ['not_mp4'] });
    const { s } = await failAfterSuccess({});
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    // O próximo vídeo vê os 84 ¢ do livro mais os 84 ¢ dele.
    const next = await t.rig.seed({ lengthS: LENGTH_S, estimate: COST_MICROS });
    const { row } = await t.rig.decide(next.proposalId);
    expect(row.facts['account.ai_spend_after_cents']).toBe(168);
  });
});
