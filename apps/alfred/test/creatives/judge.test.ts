/**
 * O motor de criativos (`creatives/judge.ts`; M5-g, T-509; ADR-041 pontos 7 a 9; RECONCILIATION G-109, G-130, G-131) com o Postgres 17
 * real, o runtime de agentes de verdade (A5 em modo falso) e a fila de verdade. O que se prova: o vídeo que o X5 guardou é checado
 * (uma reprovação objetiva o rejeita sem gastar Auditor; o que ninguém conseguiu medir não passa sozinho), o Auditor é pedido na mesma
 * transação, o veredicto é aplicado (REWORK e BLOCK rejeitam, PASS vai para a amostragem, que manda ao dono ou aprova sem amostra), uma
 * tentativa do Auditor que falha é repetida um número limitado de vezes e o dono é avisado UMA vez, e repetir qualquer passo não
 * duplica nada (INV-009: cada fato deixa o evento no Ledger; INV-011: na dúvida, o vídeo espera ou vai ao dono).
 */
import { CreativeAuditJob } from '@homefy/contracts/agents';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FakeScript } from '../../src/agents/fake/common';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { loadCreativesConfig, type CreativesConfig } from '../../src/creatives/config';
import { CreativeJudge } from '../../src/creatives/judge';
import { lockCategory } from '../../src/creatives/review-history';
import { creativeOfJob } from '../../src/creatives/worker';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { emit } from '../../src/ledger/emit';
import { createRig, eventsOf, runOf, type Rig } from '../orchestrator/rig';
import { NOW, pipelineFor } from '../agents/support';
import {
  approveRound,
  GENEROUS,
  creativesOf,
  driveAgents,
  generate,
  publishedProduct,
  requestCreatives,
  setCaps,
  type CreativeRow,
} from './run-support';

const baseConfig = loadCreativesConfig();

/** Um vídeo da bancada, com o produto e a correlação da rodada de onde veio. */
type Video = CreativeRow & { productId: string; correlationId: string };

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
let rows: Video[];
let next = 0;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  judge = judgeWith();
  await setCaps(rig, GENEROUS);
  // Duas rodadas de 15 vídeos (dois produtos): os testes consomem um vídeo cada.
  rows = [];
  for (let i = 0; i < 2; i += 1) {
    const { productId } = await publishedProduct(rig, p);
    const { result } = await requestCreatives(rig, productId, { providers: ['fake'] });
    if (!result.started) throw new Error(`a rodada não iniciou: ${result.reason}`);
    await driveAgents(rig, p, result.runId);
    await rig.orchestrator.advance(result.runId);
    await approveRound(rig, result.runId);
    const correlationId = (await runOf(rig, result.runId)).correlation_id;
    for (const row of await creativesOf(rig, result.runId)) {
      rows.push({ ...row, productId, correlationId });
    }
  }
});
afterAll(async () => {
  await rig.close();
});

const judgeWith = (config: CreativesConfig = baseConfig): CreativeJudge =>
  new CreativeJudge({
    pool: rig.pool,
    jobs: rig.queue,
    config,
    providers: loadVideoProviders(),
    clock: () => NOW,
  });
let judge: CreativeJudge;
/** Sem os 20 primeiros nem a amostra: só o que o motor decide sozinho aprova sozinho. */
const handsOff: CreativesConfig = {
  ...baseConfig,
  sampling: { ...baseConfig.sampling, first_per_category: 0, sample_pct: 0 },
};

function take(): Video {
  const row = rows[next];
  next += 1;
  if (!row) throw new Error('acabaram os vídeos semeados');
  return row;
}

interface Snapshot {
  status: string;
  rejected_by: string | null;
  checks_passed: boolean | null;
  audit_verdict: string | null;
  sampled: boolean | null;
  sample_reason: string | null;
  reviewed_via: string | null;
  audit_task_id: string | null;
  checks: Array<{ id: string; result: string; detail: string }> | null;
}

async function snap(id: string): Promise<Snapshot> {
  const { rows: found } = await rig.admin.query<Snapshot>(
    `SELECT status, rejected_by, checks_passed, audit_verdict, sampled, sample_reason, reviewed_via, audit_task_id, checks
       FROM creatives WHERE id = $1`,
    [id],
  );
  return found[0] as Snapshot;
}

interface JobView {
  data: Record<string, unknown>;
  singleton_key: string | null;
  delay_seconds: number;
}
async function jobsOf(queue: string, creativeId?: string): Promise<JobView[]> {
  const { rows: found } = await rig.admin.query<JobView>(
    `SELECT data, singleton_key, round(extract(epoch FROM (start_after - created_on)))::int AS delay_seconds
       FROM pgboss.job WHERE name = $1 AND ($2::text IS NULL OR data ->> 'creativeId' = $2) ORDER BY created_on, id`,
    [queue, creativeId ?? null],
  );
  return found;
}

const auditJobsOf = (creativeId: string) => jobsOf('agents.audit', creativeId);
const tasksOf = async (creativeId: string): Promise<Array<{ status: string }>> =>
  p.rows(
    `SELECT status FROM agent_tasks WHERE agent = 'A5' AND step_id IS NULL AND input #>> '{job,creativeId}' = $1 ORDER BY created_at, id`,
    [creativeId],
  );

const auditJob = (video: Video) =>
  CreativeAuditJob.parse({
    creativeId: video.id,
    productId: video.productId,
    correlationId: video.correlationId,
  });

/** Roda o Auditor de verdade (modo falso) sobre o vídeo, como o worker de `agents.audit` faria. */
async function audit(video: Video, runtime = p.runtime): Promise<void> {
  await runtime.auditCreative(auditJob(video));
}

const broken = (): ReturnType<typeof p.makeRuntime> =>
  p.makeRuntime(
    new FakeAgentRunner({
      scripts: {
        A5: (async () => {
          throw new Error('o modelo caiu');
        }) as FakeScript,
      },
      clock: () => NOW,
    }),
  );

describe('generated → checked | rejected: as checagens do que o X5 guardou', () => {
  it('um vídeo bom passa nas onze, vai a `checked`, deixa o evento no Ledger e o Auditor é pedido NA MESMA transação', async () => {
    const video = take();
    await generate(rig, video.id);
    expect(await judge.advance(video.id)).toEqual({
      kind: 'checked',
      unknown: [],
      auditRequested: true,
    });

    expect(await snap(video.id)).toMatchObject({
      status: 'checked',
      checks_passed: true,
      rejected_by: null,
      audit_verdict: null,
    });
    const { checks } = await snap(video.id);
    expect(checks).toHaveLength(11);
    expect(checks?.every((c) => c.result === 'pass')).toBe(true);

    const [event, ...rest] = await eventsOf(rig, 'creative.checked', video.id);
    expect(rest).toEqual([]);
    expect(event).toMatchObject({
      actor: 'system',
      payload: { passed: true, failed: [], unknown: [] },
    });

    // O pedido ao Auditor: só ids (INV-004), com a chave de deduplicação da tentativa 1 e sem atraso.
    const jobs = await auditJobsOf(video.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      data: {
        creativeId: video.id,
        productId: video.productId,
        correlationId: video.correlationId,
      },
      singleton_key: `audit:${video.id}:1`,
      delay_seconds: 0,
    });
  });

  it.each([
    ['proporção deitada', { media: { width: 1920, height: 1080 } }, ['CK-ASPECT']],
    ['arquivo mudo com roteiro que pede voz', { media: { hasAudio: false } }, ['CK-AUDIO']],
    ['arquivo cortado (menor que o piso)', { bytes: 500 }, ['CK-SIZE']],
    [
      'produto errado no vídeo',
      {
        visual: {
          inspector: 'fake-manifest',
          product: 'mismatch',
          text: 'legible',
          brands: 'none',
        },
      },
      ['CK-PRODUCT'],
    ],
    [
      'texto ilegível e marca de terceiros',
      {
        visual: {
          inspector: 'fake-manifest',
          product: 'match',
          text: 'garbled',
          brands: 'visible',
        },
      },
      ['CK-TEXT', 'CK-BRANDS'],
    ],
  ] as const)(
    '%s: rejeita (rejected_by checks) sem gastar o Auditor',
    async (_label, patch, failed) => {
      const video = take();
      await generate(rig, video.id, patch);
      expect(await judge.advance(video.id)).toEqual({
        kind: 'rejected_by_checks',
        failed: [...failed],
      });
      expect(await snap(video.id)).toMatchObject({
        status: 'rejected',
        rejected_by: 'checks',
        checks_passed: false,
        audit_verdict: null,
      });
      const [event] = await eventsOf(rig, 'creative.checked', video.id);
      expect(event).toMatchObject({ payload: { passed: false, failed: [...failed] } });
      // Reprovou: nenhuma tarefa de IA é pedida para um vídeo que já não serve.
      expect(await auditJobsOf(video.id)).toEqual([]);
    },
  );

  it('o que ninguém conseguiu medir não reprova mas também não passa sozinho: `unknown` segue ao Auditor e vai ao dono', async () => {
    const video = take();
    await generate(rig, video.id, {
      visual: { inspector: 'none', product: 'unknown', text: 'unknown', brands: 'unknown' },
    });
    expect(await judge.advance(video.id)).toEqual({
      kind: 'checked',
      unknown: ['CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS'],
      auditRequested: true,
    });
    expect(await snap(video.id)).toMatchObject({ status: 'checked', checks_passed: true });
    const [event] = await eventsOf(rig, 'creative.checked', video.id);
    expect(event).toMatchObject({
      payload: { passed: true, failed: [], unknown: ['CK-PRODUCT', 'CK-TEXT', 'CK-BRANDS'] },
    });
  });

  it('repetir o passo não duplica nada: nem a checagem, nem o evento, nem o pedido ao Auditor', async () => {
    const video = take();
    await generate(rig, video.id);
    await judge.advance(video.id);
    // Já está `checked` e sem veredicto: o motor só olha o Auditor. Ninguém atendeu o pedido ainda, então ele pede a tentativa 1 de
    // novo, com a MESMA chave: a fila (`short`) recusa a duplicata e há um pedido só.
    expect(await judge.advance(video.id)).toEqual({ kind: 'audit_requested', attempt: 1 });
    expect(await eventsOf(rig, 'creative.checked', video.id)).toHaveLength(1);
    expect(await auditJobsOf(video.id)).toHaveLength(1);
  });

  it('um vídeo que ainda não foi gerado, ou que não existe, não é do motor', async () => {
    const waiting = take(); // `requested`
    expect(await judge.advance(waiting.id)).toEqual({ kind: 'ignored', reason: 'not_waiting' });
    expect(await judge.advance('0197a5c0-0000-7000-8000-00000000dead')).toEqual({
      kind: 'ignored',
      reason: 'not_found',
    });
  });
});

describe('checked → in_review | approved | rejected: o veredicto do Auditor e a amostragem', () => {
  it('PASS num produto novo na categoria: vai ao dono como `first_in_category`', async () => {
    const video = take();
    await generate(rig, video.id);
    await judge.advance(video.id);
    await audit(video);

    expect(await judge.advance(video.id)).toEqual({
      kind: 'audited',
      verdict: 'PASS',
      next: 'in_review',
    });
    const after = await snap(video.id);
    expect(after).toMatchObject({
      status: 'in_review',
      audit_verdict: 'PASS',
      sampled: true,
      sample_reason: 'first_in_category',
      reviewed_via: null,
    });
    expect(after.audit_task_id).not.toBeNull();

    const [audited] = await eventsOf(rig, 'creative.audited', video.id);
    expect(audited).toMatchObject({
      actor: 'system',
      payload: { verdict: 'PASS', issueCount: 0, taskId: after.audit_task_id },
    });
    // Foi ao dono: não há `creative.reviewed` (quem revisa é ele).
    expect(await eventsOf(rig, 'creative.reviewed', video.id)).toEqual([]);
  });

  it('PASS fora da amostra e da categoria nova: aprovado sozinho (`reviewed_via: auto`), com `creative.reviewed`', async () => {
    const quiet = judgeWith(handsOff);
    const video = take();
    await generate(rig, video.id);
    await quiet.advance(video.id);
    await audit(video);

    expect(await quiet.advance(video.id)).toEqual({
      kind: 'audited',
      verdict: 'PASS',
      next: 'approved',
    });
    expect(await snap(video.id)).toMatchObject({
      status: 'approved',
      audit_verdict: 'PASS',
      sampled: false,
      sample_reason: null,
      reviewed_via: 'auto',
    });
    const [reviewed] = await eventsOf(rig, 'creative.reviewed', video.id);
    expect(reviewed).toMatchObject({
      actor: 'system',
      payload: { decision: 'approved', via: 'auto', reasons: [], requiredReason: null },
    });
  });

  it('o que ninguém viu (visual `unknown`) vai ao dono mesmo com a amostragem desligada (INV-011)', async () => {
    const quiet = judgeWith(handsOff);
    const video = take();
    await generate(rig, video.id, {
      visual: { inspector: 'none', product: 'unknown', text: 'unknown', brands: 'unknown' },
    });
    await quiet.advance(video.id);
    await audit(video);
    expect(await quiet.advance(video.id)).toEqual({
      kind: 'audited',
      verdict: 'PASS',
      next: 'in_review',
    });
    expect(await snap(video.id)).toMatchObject({
      status: 'in_review',
      sampled: true,
      sample_reason: 'visual_unverified',
    });
  });

  it('BLOCK (o roteiro do vídeo ganhou uma promessa que o código enxerga) rejeita: `rejected_by auditor`, e o dono pode apelar depois', async () => {
    const video = take();
    await generate(rig, video.id);
    await judge.advance(video.id);
    await rig.admin.query('ALTER TABLE creatives DISABLE TRIGGER creatives_guard');
    try {
      await rig.admin.query(
        `UPDATE creatives
            SET script = jsonb_set(script, '{beats,3,spoken}', '"Ships in 2 days with express delivery."'::jsonb)
          WHERE id = $1`,
        [video.id],
      );
    } finally {
      await rig.admin.query('ALTER TABLE creatives ENABLE TRIGGER creatives_guard');
    }
    await audit(video);

    expect(await judge.advance(video.id)).toEqual({
      kind: 'audited',
      verdict: 'BLOCK',
      next: 'rejected',
    });
    expect(await snap(video.id)).toMatchObject({
      status: 'rejected',
      rejected_by: 'auditor',
      audit_verdict: 'BLOCK',
      sampled: null,
    });
    const { rows: found } = await rig.admin.query<{ audit_issues: Array<{ check: string }> }>(
      `SELECT audit_issues FROM creatives WHERE id = $1`,
      [video.id],
    );
    expect(found[0]?.audit_issues.some((i) => i.check === 'C4')).toBe(true);
    const [audited] = await eventsOf(rig, 'creative.audited', video.id);
    expect(audited).toMatchObject({ payload: { verdict: 'BLOCK' } });
    // O dono recorre por cima do Auditor: a aresta existe só para o que o Auditor rejeitou, e o veredicto não muda.
    await rig.admin.query(
      `UPDATE creatives SET status = 'in_review', rejected_by = NULL, review_decision = 'appeal' WHERE id = $1`,
      [video.id],
    );
    expect(await snap(video.id)).toMatchObject({ status: 'in_review', audit_verdict: 'BLOCK' });
  });

  it('o veredicto é aplicado uma vez: avisos repetidos não mudam o vídeo nem duplicam o evento', async () => {
    const quiet = judgeWith(handsOff);
    const video = take();
    await generate(rig, video.id);
    await quiet.advance(video.id);
    await audit(video);
    await quiet.advance(video.id);
    expect(await quiet.advance(video.id)).toEqual({ kind: 'ignored', reason: 'not_waiting' });
    expect(await eventsOf(rig, 'creative.audited', video.id)).toHaveLength(1);
    expect(await eventsOf(rig, 'creative.reviewed', video.id)).toHaveLength(1);
  });
});

describe('a amostragem trava a categoria: dois vídeos auditados juntos não contam o mesmo "primeiro"', () => {
  /** Um produto só do teste, numa categoria só dele (nenhum vídeo anterior conta como "primeiro"), com dois vídeos prontos para o veredicto. */
  async function racingPair(racing: CreativeJudge): Promise<Video[]> {
    const { productId } = await publishedProduct(rig, p);
    await rig.admin.query(`UPDATE products SET category = 'corrida' WHERE id = $1`, [productId]);
    const { result } = await requestCreatives(rig, productId, { providers: ['fake'] });
    if (!result.started) throw new Error(`a rodada não iniciou: ${result.reason}`);
    await driveAgents(rig, p, result.runId);
    await rig.orchestrator.advance(result.runId);
    await approveRound(rig, result.runId);
    const correlationId = (await runOf(rig, result.runId)).correlation_id;
    const pair = (await creativesOf(rig, result.runId))
      .slice(0, 2)
      .map((row): Video => ({ ...row, productId, correlationId }));
    for (const video of pair) {
      await generate(rig, video.id);
      await racing.advance(video.id);
      await audit(video);
    }
    return pair;
  }

  const oneFirst = (): CreativeJudge =>
    judgeWith({
      ...baseConfig,
      sampling: { ...baseConfig.sampling, first_per_category: 1, sample_pct: 0 },
    });

  it('com `first_per_category` 1 e sem amostra, de dois PASS simultâneos exatamente um vai ao dono', async () => {
    const racing = oneFirst();
    const pair = await racingPair(racing);
    const outcomes = await Promise.all(pair.map((video) => racing.advance(video.id)));
    const nexts = outcomes.map((o) => (o.kind === 'audited' ? o.next : o.kind)).sort();
    expect(nexts).toEqual(['approved', 'in_review']);
    const reasons = await rig.admin.query<{ sample_reason: string | null }>(
      `SELECT sample_reason FROM creatives WHERE id = ANY($1::uuid[]) AND status = 'in_review'`,
      [pair.map((v) => v.id)],
    );
    expect(reasons.rows).toEqual([{ sample_reason: 'first_in_category' }]);
  });

  it('a decisão ESPERA quem já está decidindo na mesma categoria (a trava é de verdade, não sorte de horário)', async () => {
    const racing = oneFirst();
    const [first] = await racingPair(racing);
    const holder = await rig.pool.connect();
    try {
      await holder.query('BEGIN');
      await lockCategory(holder, 'corrida'); // outra decisão da mesma categoria, ainda não confirmada
      const pending = racing.advance((first as Video).id);
      const state = await Promise.race([
        pending.then(() => 'terminou'),
        new Promise<string>((resolve) => setTimeout(() => resolve('esperando'), 500)),
      ]);
      expect(state).toBe('esperando');
      await holder.query('COMMIT');
      expect(await pending).toMatchObject({ kind: 'audited', verdict: 'PASS' });
    } finally {
      holder.release();
    }
  });
});

describe('o Auditor que falha: tentativas limitadas, pausas crescentes e UM aviso ao dono por dia', () => {
  const pauses = baseConfig.audit.retry_after_seconds;
  const attempts = pauses.length + 1;

  it('cada tentativa perdida leva a outra, esperando a pausa da vez; esgotadas, o vídeo espera em `checked` e o dono é avisado', async () => {
    const video = take();
    await generate(rig, video.id);
    await judge.advance(video.id);
    expect(await auditJobsOf(video.id)).toHaveLength(1);

    // Tentativa 1 perdida (o modelo caiu): o motor pede a 2, esperando a primeira pausa; a 2 se perde: pede a 3, esperando a segunda...
    for (let attempt = 1; attempt < attempts; attempt += 1) {
      await audit(video, broken());
      expect(await judge.advance(video.id)).toEqual({
        kind: 'audit_requested',
        attempt: attempt + 1,
      });
      expect((await auditJobsOf(video.id)).at(-1)).toMatchObject({
        singleton_key: `audit:${video.id}:${attempt + 1}`,
        delay_seconds: pauses[attempt - 1],
      });
    }
    // A última também se perde: acabou.
    await audit(video, broken());
    expect(await judge.advance(video.id)).toEqual({ kind: 'audit_gave_up', attempts });
    expect((await tasksOf(video.id)).map((t) => t.status)).toEqual(
      Array.from({ length: attempts }, () => 'error'),
    );

    // O vídeo fica onde está (não há aresta para `failed`) e o dono é avisado UMA vez, por mais que o motor volte a olhar.
    expect(await snap(video.id)).toMatchObject({ status: 'checked', audit_verdict: null });
    await judge.advance(video.id);
    await judge.advance(video.id);
    const warned = await rig.admin.query<{ detail: string }>(
      `SELECT payload ->> 'detail' AS detail FROM events
        WHERE type = 'health.degraded' AND payload ->> 'component' = 'creatives' AND idempotency_key LIKE $1`,
      [`creative-audit-gave-up:${video.id}:%`],
    );
    expect(warned.rows).toHaveLength(1);
    expect(warned.rows[0]?.detail).toMatch(new RegExp(`depois de ${attempts} tentativas`));
    // Nada novo foi pedido ao Auditor depois da desistência.
    expect(await auditJobsOf(video.id)).toHaveLength(attempts);
  });

  it('só as tentativas da janela contam: passado o dia, o Alfred tenta de novo sozinho (e avisa de novo se continuar falhando)', async () => {
    const video = take();
    await generate(rig, video.id);
    await judge.advance(video.id);
    for (let i = 0; i < attempts; i += 1) {
      await audit(video, broken());
      await judge.advance(video.id);
    }
    expect(await judge.advance(video.id)).toMatchObject({ kind: 'audit_gave_up' });

    // O dia seguinte: as tarefas antigas saem da janela (o gatilho que protege a tarefa sai do caminho só para o relógio andar).
    await rig.admin.query('ALTER TABLE agent_tasks DISABLE TRIGGER agent_tasks_guard');
    try {
      await rig.admin.query(
        `UPDATE agent_tasks SET created_at = created_at - interval '25 hours'
          WHERE agent = 'A5' AND step_id IS NULL AND input #>> '{job,creativeId}' = $1`,
        [video.id],
      );
    } finally {
      await rig.admin.query('ALTER TABLE agent_tasks ENABLE TRIGGER agent_tasks_guard');
    }
    expect(await judge.advance(video.id)).toEqual({ kind: 'audit_requested', attempt: 1 });
  });

  it('uma tentativa que deu certo depois de uma perdida vale (o motor não pede outra)', async () => {
    const video = take();
    await generate(rig, video.id);
    await judge.advance(video.id);
    await audit(video, broken());
    expect(await judge.advance(video.id)).toMatchObject({ kind: 'audit_requested', attempt: 2 });
    await audit(video); // a segunda tentativa funciona
    expect(await judge.advance(video.id)).toMatchObject({ kind: 'audited', verdict: 'PASS' });
  });
});

describe('os avisos que chegam à fila e a varredura de segurança', () => {
  it('o evento `creative.ready` e o fim da tarefa do Auditor apontam para o vídeo; qualquer outro aviso passa sem efeito', async () => {
    const video = take();
    await generate(rig, video.id);
    // `creative.ready` de verdade é do X5; aqui o evento sai como ele o emitiria.
    const ready = await emit(rig.db.pool('executor_rw'), {
      type: 'creative.ready',
      subject: { type: 'creative', id: video.id },
      actor: 'executor:X5',
      payload: { creativeId: video.id, costUsdMicros: 840_000 },
    });
    expect(await creativeOfJob(rig.pool, { eventId: ready.id })).toBe(video.id);

    await judge.advance(video.id);
    await audit(video);
    const [task] = await p.rows<{ id: string }>(
      `SELECT id FROM agent_tasks WHERE agent = 'A5' AND step_id IS NULL AND input #>> '{job,creativeId}' = $1`,
      [video.id],
    );
    const finished = await rig.admin.query<{ id: string }>(
      `SELECT id FROM events WHERE type = 'agent.task.finished' AND payload ->> 'taskId' = $1`,
      [task?.id],
    );
    expect(await creativeOfJob(rig.pool, { eventId: finished.rows[0]?.id })).toBe(video.id);

    // O aviso direto da varredura.
    expect(await creativeOfJob(rig.pool, { creativeId: video.id })).toBe(video.id);

    // O fim de uma tarefa de agente de PASSO (o brief, o roteiro) não é de vídeo.
    const other = await rig.admin.query<{ id: string }>(
      `SELECT e.id FROM events e JOIN agent_tasks t ON t.id = (e.payload ->> 'taskId')::uuid
        WHERE e.type = 'agent.task.finished' AND t.step_id IS NOT NULL LIMIT 1`,
    );
    expect(other.rows[0]).toBeDefined();
    expect(await creativeOfJob(rig.pool, { eventId: other.rows[0]?.id })).toBeNull();
  });

  it('a varredura enfileira só os vídeos parados em `generated` ou em `checked` sem veredicto, e nunca os que esgotaram o Auditor', async () => {
    const stuck = take();
    await generate(rig, stuck.id);
    const fresh = take();
    await generate(rig, fresh.id);
    const exhausted = take();
    await generate(rig, exhausted.id);
    await judge.advance(exhausted.id);
    for (let i = 0; i <= baseConfig.audit.retry_after_seconds.length; i += 1) {
      await audit(exhausted, broken());
    }
    // Só o `stuck` e o `exhausted` ficaram parados há tempo (o gatilho carimba `updated_at`, então ele sai do caminho para o ajuste).
    await rig.admin.query('ALTER TABLE creatives DISABLE TRIGGER creatives_guard');
    try {
      await rig.admin.query(
        `UPDATE creatives SET updated_at = now() - interval '1 hour' WHERE id = ANY($1::uuid[])`,
        [[stuck.id, exhausted.id]],
      );
    } finally {
      await rig.admin.query('ALTER TABLE creatives ENABLE TRIGGER creatives_guard');
    }

    const before = (await jobsOf('creatives.advance')).length;
    const swept = await judge.sweep();
    const jobs = (await jobsOf('creatives.advance')).slice(before);
    expect(jobs.map((j) => j.data.creativeId)).toContain(stuck.id);
    expect(jobs.map((j) => j.data.creativeId)).not.toContain(exhausted.id);
    expect(jobs.map((j) => j.data.creativeId)).not.toContain(fresh.id);
    expect(swept).toBe(jobs.length);
    // Duas varreduras seguidas não empilham o mesmo vídeo (a fila é `short`).
    await judge.sweep();
    expect(
      (await jobsOf('creatives.advance')).filter((j) => j.data.creativeId === stuck.id),
    ).toHaveLength(1);
  });
});
