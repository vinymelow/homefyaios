/**
 * O executor X5, vídeo (T-506; ADR-041 pontos 3 a 6; IMPLEMENTATION.md §10.6; RECONCILIATION G-113, G-115), com Postgres 17 de verdade,
 * a política de verdade, o provedor FALSO de processo e o armazenamento em memória.
 *
 *   INV-002  só o que está liberado executa, e a política roda DE NOVO no instante da execução, com a conta do dia e do produto;
 *   INV-003  a ação nasce `started`, guarda como desfazer ANTES do efeito e deixa evento no Ledger;
 *   INV-009  o estado do vídeo e o evento que o conta vão na mesma transação;
 *   INV-010  o custo entra no livro em micro-dólar inteiro, uma vez só, assim que o provedor diz que terminou;
 *   INV-011  na dúvida, não gasta: kill switch, política que mudou, licença não confirmada, duração que o provedor não aceita.
 */
import { createHash } from 'node:crypto';
import { raiseKillswitch } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  UnavailableFrameInspector,
  type FrameInspector,
} from '../../src/creatives/frame-inspector';
import { probeMp4 } from '../../src/creatives/mp4';
import {
  COST_MICROS,
  createX5Bench,
  LENGTH_S,
  licensed,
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

describe('o laço do X5 com o provedor falso', () => {
  it('percorre o laço em passadas: envia, consulta, baixa, confere, guarda e conclui, com o custo no livro', async () => {
    const s = await t.allowed();

    // Passada 1: a ação nasce, o vídeo vai a "enviando" e o provedor recebe o pedido UMA vez.
    expect(await t.x5.run(s.proposalId)).toEqual({ kind: 'waiting', seconds: 1 });
    expect(await t.proposalStatus(s.proposalId)).toBe('executing');
    expect(await t.action(s.proposalId)).toMatchObject({
      status: 'started',
      executor: 'X5',
      idempotency_key: `x5:${s.proposalId}`,
      // INV-003: como desfazer fica gravado ANTES do efeito (o arquivo ainda não existe).
      rollback: { kind: 'creative.discard', creativeId: s.creativeId, objectKey: null },
      // INV-002: a reavaliação de agora fica registrada na ação, antes de qualquer efeito.
      response: {
        reevaluation: { decision: 'ALLOW', valid: true, aiSpendAfterCents: 84 },
        estimate: { usdMicros: COST_MICROS, seconds: LENGTH_S, provider: 'fake' },
        submit: { adopted: false },
      },
    });
    const submitted = await t.creative(s.creativeId);
    expect(submitted).toMatchObject({ status: 'generating', provider_state: 'submitted' });
    expect(submitted.provider_job_id).toBe(t.server.jobs()[0]?.id);
    expect(submitted.submit_started_at).not.toBeNull();
    expect(submitted.submitted_at).not.toBeNull();
    expect(submitted.generated_at).toBeNull();
    expect(t.server.counts()).toMatchObject({ accepted: 1, chargedSeconds: LENGTH_S });
    // O pedido leva a referência única gravada ANTES do envio (G-113); no M5 é só texto (G-119).
    expect(t.server.jobs()[0]).toMatchObject({
      clientRef: s.clientRef,
      seconds: LENGTH_S,
      aspect: '9:16',
      images: [],
    });
    expect(await t.costs(s.creativeId)).toHaveLength(0); // o provedor ainda não disse que terminou

    // Passada 2: o provedor ainda não terminou.
    expect(await t.x5.run(s.proposalId)).toEqual({ kind: 'waiting', seconds: 1 });
    expect(await t.costs(s.creativeId)).toHaveLength(0);

    // Passada 3: terminou. O custo entra no livro, o arquivo é baixado, conferido e guardado, e tudo vira um fato só.
    const outcome = await t.x5.run(s.proposalId);
    expect(outcome).toMatchObject({ kind: 'succeeded' });

    const keys = t.media.keys();
    expect(keys).toHaveLength(1);
    const key = keys[0] as string;
    const bytes = t.media.bytesOf(key) as Uint8Array;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    expect(key).toBe(`creatives/${s.productId}/${s.creativeId}/${sha256}.mp4`);
    expect(t.media.putCount).toBe(1);

    expect(await t.creative(s.creativeId)).toMatchObject({
      status: 'generated',
      provider_state: 'succeeded',
      cost: COST_MICROS,
      media_uri: `r2:${key}`,
      media_sha256: sha256,
      media_bytes: bytes.byteLength,
      media_type: 'video/mp4',
      media: { ...probeMp4(bytes), sha256 },
    });
    expect((await t.creative(s.creativeId)).generated_at).not.toBeNull();
    expect(await t.costs(s.creativeId)).toEqual([
      {
        provider: 'fake',
        kind: 'video',
        units: LENGTH_S,
        cost: COST_MICROS,
        product_id: s.productId,
        ref_type: 'creative',
        ref_id: s.creativeId,
      },
    ]);

    expect(await t.proposalStatus(s.proposalId)).toBe('executed');
    const action = await t.action(s.proposalId);
    expect(action).toMatchObject({
      status: 'succeeded',
      error: null,
      external_ref: submitted.provider_job_id,
      rollback: { kind: 'creative.discard', creativeId: s.creativeId, objectKey: key },
      // O que as passadas anteriores descobriram continua na ação, junto com o que esta descobriu.
      response: {
        reevaluation: { decision: 'ALLOW', valid: true },
        estimate: { usdMicros: COST_MICROS },
        cost: { usdMicros: COST_MICROS, seconds: LENGTH_S, recorded: true },
        media: { key, bytes: bytes.byteLength, sha256 },
      },
    });

    // INV-009: o Ledger conta o que aconteceu, assinado pelo X5.
    const started = await t.events('action.started', action?.id);
    const succeeded = await t.events('action.succeeded', action?.id);
    const ready = await t.events('creative.ready', s.creativeId);
    expect(started).toHaveLength(1);
    expect(succeeded).toHaveLength(1);
    expect(ready).toHaveLength(1);
    expect(started[0]).toMatchObject({ actor: 'executor:X5' });
    expect(succeeded[0]).toMatchObject({
      actor: 'executor:X5',
      payload: { externalRef: submitted.provider_job_id },
    });
    expect(ready[0]).toMatchObject({
      actor: 'executor:X5',
      payload: { creativeId: s.creativeId, costUsdMicros: COST_MICROS },
    });
  });

  it('a aprovação do dono também libera, e a política de agora é conferida do mesmo jeito', async () => {
    const s = await t.approved();
    expect(await t.proposalStatus(s.proposalId)).toBe('approved');
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(await t.creative(s.creativeId)).toMatchObject({
      status: 'generated',
      cost: COST_MICROS,
    });
    expect((await t.action(s.proposalId))?.response).toMatchObject({
      reevaluation: { valid: true },
    });
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('uma passada depois de concluído não faz nada: não paga, não guarda, não repete evento', async () => {
    const s = await t.allowed();
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(await t.x5.run(s.proposalId)).toEqual({ kind: 'ignored', reason: 'already_done' });
    expect(await t.x5.run(s.proposalId, { trigger: 'poll' })).toEqual({
      kind: 'ignored',
      reason: 'already_done',
    });
    expect(t.server.counts().accepted).toBe(1);
    expect(t.media.putCount).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
    expect(await t.events('creative.ready', s.creativeId)).toHaveLength(1);
  });

  it('o X5 guarda o que o provedor entregou sem julgar o conteúdo: um vídeo deitado vira `generated` com as dimensões sondadas', async () => {
    t.server.configure({ nextDefects: ['landscape'] });
    const s = await t.allowed();
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    const creative = await t.creative(s.creativeId);
    expect(creative.status).toBe('generated');
    // Quem recusa um vídeo deitado são as checagens do motor (CK-*, M5-g); o dinheiro já foi gasto e está no livro.
    const media = creative.media as { width: number; height: number };
    expect(media.width).toBeGreaterThan(media.height);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o inspetor de quadros olha o arquivo com os bytes na mão e o X5 só GUARDA o que ele viu, sem julgar (M5-g)', async () => {
    const clean = await t.allowed();
    expect(await t.finish(clean.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect((await t.creative(clean.creativeId)).visual).toEqual({
      inspector: 'fake-manifest',
      product: 'match',
      text: 'legible',
      brands: 'none',
    });

    // Um defeito do que o vídeo "mostra" não impede o X5 de guardar: o custo já foi gasto, e quem reprova é o motor de criativos.
    t.server.configure({ nextDefects: ['wrong_product'] });
    const wrong = await t.allowed();
    expect(await t.finish(wrong.proposalId)).toMatchObject({ kind: 'succeeded' });
    const stored = await t.creative(wrong.creativeId);
    expect(stored.status).toBe('generated');
    expect(stored.visual).toMatchObject({ inspector: 'fake-manifest', product: 'mismatch' });

    t.server.configure({ nextDefects: ['garbled_text'] });
    const garbled = await t.allowed();
    expect(await t.finish(garbled.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect((await t.creative(garbled.creativeId)).visual).toMatchObject({ text: 'garbled' });

    t.server.configure({ nextDefects: ['brand_visible'] });
    const branded = await t.allowed();
    expect(await t.finish(branded.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect((await t.creative(branded.creativeId)).visual).toMatchObject({ brands: 'visible' });
  });

  it('sem inspetor de verdade (o padrão fora do modo falso) ninguém viu os quadros: tudo `unknown`, e o vídeo vai ao dono', async () => {
    const s = await t.allowed();
    const x5 = t.executor({ inspector: new UnavailableFrameInspector() });
    expect(await t.finish(s.proposalId, x5)).toMatchObject({ kind: 'succeeded' });
    expect((await t.creative(s.creativeId)).visual).toEqual({
      inspector: 'none',
      product: 'unknown',
      text: 'unknown',
      brands: 'unknown',
    });
  });

  it('um inspetor que quebra não perde o vídeo (o custo já foi gasto): ele segue guardado, sem resposta visual', async () => {
    const s = await t.allowed();
    const broken: FrameInspector = {
      id: 'fake-manifest',
      inspect: () => Promise.reject(new Error('o modelo de visão caiu')),
    };
    const x5 = t.executor({ inspector: broken });
    expect(await t.finish(s.proposalId, x5)).toMatchObject({ kind: 'succeeded' });
    const creative = await t.creative(s.creativeId);
    expect(creative.status).toBe('generated');
    expect(creative.visual).toEqual({
      inspector: 'fake-manifest',
      product: 'unknown',
      text: 'unknown',
      brands: 'unknown',
    });
    expect(
      t.log.entries.some(
        (e) => e.level === 'warn' && /inspetor de quadros falhou/.test(e.msg ?? ''),
      ),
    ).toBe(true);
  });

  it('nada do que o provedor diz vai para a frase do dono: só o motivo estável e a frase do próprio Alfred', async () => {
    t.server.configure({ nextDefects: ['provider_failed'] });
    const s = await t.allowed();
    const outcome = await t.finish(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'generation_failed');
    // O motivo que a falsa deu ("a falsa informou que a geração falhou") é texto de fora (INV-004) e não entra na frase.
    expect(creative.failure_message).not.toMatch(/a falsa informou/);
    expect(creative.failure_message).toMatch(/nada foi cobrado/);
  });
});

describe('antes de gastar: o que recusa sem enviar nem cobrar', () => {
  it('a política mudou depois da liberação (o teto do dia caiu): recusa, e o dono lê por quê (INV-002)', async () => {
    const s = await t.allowed();
    await t.rig.setLimits({ daily: 50 }); // 84 ¢ não cabem mais
    const outcome = await t.x5.run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'policy_changed');
    expect(creative.failure_message).toMatch(/política negou/);
    expect(creative.failure_message).toMatch(/Nada foi enviado ao provedor/);
    expect(creative.provider_state).toBe('none');
    await t.expectNothingSpent(s);
  });

  it('o teto por vídeo caiu: recusa do mesmo jeito', async () => {
    const s = await t.allowed();
    await t.rig.setLimits({ video: 10 });
    const outcome = await t.x5.run(s.proposalId);
    await t.expectFailed(s, outcome, 'policy_changed');
    await t.expectNothingSpent(s);
  });

  it('o Auditor deixou de aprovar o roteiro depois da liberação pela política: não executa (a liberação era da regra)', async () => {
    const s = await t.allowed();
    await t.rig.audit(s, 'REWORK'); // um veredicto mais novo sobre o mesmo brief
    const outcome = await t.x5.run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'policy_changed');
    expect(creative.failure_message).toMatch(/passou a exigir aprovação/);
    await t.expectNothingSpent(s);
  });

  it('com o kill switch no nível 3 a proposta liberada nem começa: nada nasce, nada é enviado (INV-011)', async () => {
    const s = await t.allowed();
    await raiseKillswitch(t.rig.executor(), { level: 3, reason: 'teste', actor: 'executor:X5' });
    expect(await t.x5.run(s.proposalId)).toEqual({ kind: 'ignored', reason: 'frozen' });
    expect(await t.action(s.proposalId)).toBeUndefined();
    expect(await t.proposalStatus(s.proposalId)).toBe('allowed');
    expect(await t.creative(s.creativeId)).toMatchObject({ status: 'requested' });
    await t.expectNothingSpent(s);
  });

  it('o kill switch que sobe DEPOIS de a ação começar e antes do envio recusa o vídeo com o motivo certo', async () => {
    const s = await t.allowed();
    // O banco pisca na reavaliação: a ação já nasceu `started`, o vídeo segue `requested` e nada saiu.
    const flaky = t.executor({
      loadFacts: () => Promise.reject(new Error('o banco piscou')),
    });
    await expect(flaky.run(s.proposalId)).rejects.toThrow('o banco piscou');
    expect(await t.proposalStatus(s.proposalId)).toBe('executing');
    expect(await t.creative(s.creativeId)).toMatchObject({ status: 'requested' });
    expect(await t.action(s.proposalId)).toMatchObject({ status: 'started' });

    await raiseKillswitch(t.rig.executor(), { level: 3, reason: 'teste', actor: 'executor:X5' });
    const outcome = await t.x5.run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'kill_switch');
    expect(creative.failure_message).toMatch(/nível 3/);
    await t.expectNothingSpent(s);
  });

  it('a queda do banco antes do envio é só infraestrutura: a passada seguinte recomeça de `requested` e envia UMA vez', async () => {
    const s = await t.allowed();
    const flaky = t.executor({ loadFacts: () => Promise.reject(new Error('o banco piscou')) });
    await expect(flaky.run(s.proposalId)).rejects.toThrow('o banco piscou');
    expect(await t.x5.run(s.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.finish(s.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.costs(s.creativeId)).toHaveLength(1);
  });

  it('o provedor sem licença de uso comercial confirmada (P3) não gera, mesmo com o dono tendo aprovado o cartão', async () => {
    const s = await t.approved({ provider: 'kling', estimate: COST_MICROS });
    const kling = wrapProvider(t.provider, { id: 'kling', config: t.rig.catalog.get('kling') });
    const outcome = await t.executor({ provider: kling }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'provider_not_licensed');
    expect(creative.failure_message).toMatch(/pendência P3/);
    await t.expectNothingSpent(s);
  });

  it('a duração que o provedor não aceita (a Kling faz 5 ou 10 s) recusa antes de gastar', async () => {
    const catalog = licensed(t.rig.catalog, 'kling');
    const s = await t.approved({ provider: 'kling', lengthS: 7, estimate: 588_000 });
    const kling = wrapProvider(t.provider, { id: 'kling', config: catalog.get('kling') });
    const outcome = await t.executor({ provider: kling, catalog }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'provider_limit');
    expect(creative.failure_message).toMatch(/não gera vídeos de 7 s/);
    await t.expectNothingSpent(s);
  });

  it('o preço do provedor subiu depois da proposta: recusa, porque o teto foi autorizado sobre o preço antigo', async () => {
    const s = await t.allowed();
    const dearer = wrapProvider(t.provider, {
      estimate: (seconds) => ({
        usdMicros: t.provider.estimate(seconds).usdMicros + 10_000,
        seconds,
      }),
    });
    const outcome = await t.executor({ provider: dearer }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'policy_changed');
    expect(creative.failure_message).toMatch(/subiu depois da proposta/);
    await t.expectNothingSpent(s);
  });

  it('o vídeo pede um provedor e o executor está configurado para outro: recusa', async () => {
    const s = await t.approved({ provider: 'veo', lengthS: 8, estimate: 3_200_000 });
    const outcome = await t.x5.run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'provider_unavailable');
    expect(creative.failure_message).toMatch(/pede Veo/);
    await t.expectNothingSpent(s);
  });

  it('sem provedor configurado (VIDEO_PROVIDER) o X5 não gera nada: o vídeo termina `failed`, em vez de esperar para sempre', async () => {
    const s = await t.allowed();
    const outcome = await t.executor({ provider: null, media: null }).run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'provider_unavailable');
    expect(creative.failure_message).toMatch(/VIDEO_PROVIDER/);
    await t.expectNothingSpent(s);
  });

  it('o roteiro guardado que não bate com o contrato nunca chega ao provedor', async () => {
    const s = await t.allowed({ script: { video_brief: { length_s: LENGTH_S } } });
    const outcome = await t.x5.run(s.proposalId);
    const creative = await t.expectFailed(s, outcome, 'submit_refused');
    expect(creative.failure_message).toMatch(/roteiro guardado não bate com o contrato/);
    await t.expectNothingSpent(s);
  });

  it('só executa o que está liberado: proposta inexistente, ainda sem decisão ou de outra ação é ignorada', async () => {
    expect(await t.x5.run('018f0000-0000-7000-8000-000000000000')).toEqual({
      kind: 'ignored',
      reason: 'not_found',
    });
    const pending = await t.rig.seed({ lengthS: LENGTH_S, estimate: COST_MICROS });
    expect(await t.x5.run(pending.proposalId)).toEqual({ kind: 'ignored', reason: 'not_released' });
    expect(await t.action(pending.proposalId)).toBeUndefined();
    expect(await t.creative(pending.creativeId)).toMatchObject({ status: 'requested' });
    await t.expectNothingSpent(pending);
  });

  it('o motor cancelou o vídeo enquanto a proposta esperava: o X5 não o gera', async () => {
    const s = await t.allowed();
    await t.rig
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'cancelled', failure_message = 'cancelado no teste' WHERE id = $1`,
        [s.creativeId],
      );
    expect(await t.x5.run(s.proposalId)).toEqual({ kind: 'ignored', reason: 'cancelled' });
    expect(await t.action(s.proposalId)).toBeUndefined();
    await t.expectNothingSpent(s);
  });
});

describe('a ordem na fila e a trava do gasto (ADR-041 ponto 4)', () => {
  /** Dois vídeos de 84 ¢ liberados com um teto de 200 ¢; depois o teto encolhe para 100 ¢: só cabe um. */
  async function twoThenShrink(): Promise<{
    first: Awaited<ReturnType<X5Bench['allowed']>>;
    second: Awaited<ReturnType<X5Bench['allowed']>>;
  }> {
    await t.rig.setLimits({ daily: 200 });
    const first = await t.allowed();
    const second = await t.allowed();
    await t.rig.setLimits({ daily: 100 });
    return { first, second };
  }

  it('se a margem do dia encolheu no meio do lote, é o FIM da fila que não passa, mesmo que ele chegue primeiro ao executor', async () => {
    const { first, second } = await twoThenShrink();
    // O segundo chega primeiro ao executor, mas a reserva do primeiro vem antes da dele e já conta.
    const refused = await t.x5.run(second.proposalId);
    await t.expectFailed(second, refused, 'policy_changed');
    expect(t.server.counts().accepted).toBe(0);
    // O primeiro, que está na frente da fila, passa.
    expect(await t.x5.run(first.proposalId)).toMatchObject({ kind: 'waiting' });
    expect(t.server.jobs().map((j) => j.clientRef)).toEqual([first.clientRef]);
  });

  it('duas passadas AO MESMO TEMPO para vídeos diferentes: a trava do gasto serializa e o teto vale', async () => {
    const { first, second } = await twoThenShrink();
    const [a, b] = await Promise.all([t.x5.run(first.proposalId), t.x5.run(second.proposalId)]);
    expect(a).toMatchObject({ kind: 'waiting' });
    expect(b).toMatchObject({ kind: 'failed', code: 'policy_changed' });
    expect(t.server.counts().accepted).toBe(1);
    expect(await t.creative(second.creativeId)).toMatchObject({ status: 'failed' });
  });

  it('um vídeo que já gerou conta uma vez só: o livro, e nunca o livro mais a reserva (sem contar em dobro)', async () => {
    await t.rig.setLimits({ daily: 200 }); // cabem dois de 84 ¢ (168), não três (252)
    const first = await t.allowed();
    expect(await t.finish(first.proposalId)).toMatchObject({ kind: 'succeeded' });
    const second = await t.allowed();
    expect(await t.finish(second.proposalId)).toMatchObject({ kind: 'succeeded' });
    // O terceiro já nasce negado pela política (168 + 84 > 200): o livro tem os dois custos, cada um uma vez.
    const third = await t.rig.seed({ lengthS: LENGTH_S, estimate: COST_MICROS });
    const { row } = await t.rig.decide(third.proposalId);
    expect(row.rule_ids).toEqual(['LIM-AI-DAILY']);
    expect(row.facts['account.ai_spend_after_cents']).toBe(252);
  });

  it('duas passadas AO MESMO TEMPO para o MESMO vídeo: só uma anda, e o provedor recebe um pedido', async () => {
    const s = await t.allowed();
    const outcomes = await Promise.all([t.x5.run(s.proposalId), t.x5.run(s.proposalId)]);
    expect(outcomes.map((o) => o.kind).sort()).toEqual(['ignored', 'waiting']);
    expect(outcomes.find((o) => o.kind === 'ignored')).toEqual({ kind: 'ignored', reason: 'busy' });
    expect(t.server.counts().accepted).toBe(1);
  });
});
