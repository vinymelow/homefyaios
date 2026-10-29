/**
 * O motor de criativos (M5-g; ADR-041 pontos 7 a 9; RECONCILIATION G-109, G-130, G-131): o que acontece com um vídeo DEPOIS de o X5
 * guardá-lo, até ele estar com o dono ou aprovado. Roda no `alfred-scheduler` como `scheduler_rw`, sem modelo e sem credencial:
 *
 *   `generated`           roda as checagens (`checks.ts`) com o que o X5 gravou. Uma reprovação objetiva rejeita (`rejected_by: checks`),
 *                         sem gastar Auditor nem a atenção do dono; senão o vídeo vai a `checked` e o Auditor é pedido;
 *   `checked`, sem veredicto  pede UMA tarefa do A5 sobre o vídeo (fila `agents.audit`, sem passo de playbook) e, quando ela termina,
 *                         aplica o veredicto: REWORK e BLOCK rejeitam (`rejected_by: auditor`, o dono pode apelar); PASS segue para a
 *                         amostragem (`decideReview`, pura), que manda o vídeo ao dono (`in_review`) ou o aprova sozinho (`approved`).
 *
 * Cada passo é UMA transação com a linha do vídeo travada, e o evento que conta o que aconteceu vai nela (INV-009). Repetir é sempre
 * seguro (o motor relê o estado e decide de novo): os eventos, a varredura e o pg-boss podem entregar o mesmo aviso mais de uma vez.
 * Uma tentativa do Auditor que falha é repetida um número LIMITADO de vezes, com pausas crescentes (`creatives.yaml`); esgotadas, o
 * vídeo espera em `checked` e o dono é avisado, sem gastar em laço (INV-011). Só as tentativas da janela contam, então um problema
 * longo do modelo não prende o vídeo para sempre: no dia seguinte o Alfred tenta de novo.
 */
import { CreativeCheck, type VideoProviderId } from '@homefy/contracts';
import {
  AuditVerdict,
  CreativeAuditJob,
  CreativeScript,
  type CreativeAuditJob as CreativeAuditJobData,
} from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type Queryable } from '@homefy/db';
import { z } from 'zod';
import { auditCreativeVideo, loadCreativeAuditInput } from '../audit/creative';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { runChecks, summarizeChecks, type CheckSubject, type StoredProbe } from './checks';
import type { CreativesConfig } from './config';
import { parseVisual } from './frame-inspector';
import { lastIntake } from './preflight';
import { CREATIVE_QUEUES } from './queues';
import { decideReview } from './review';
import { categoryOf, lockCategory, readReviewHistory } from './review-history';
import type { VideoProviderCatalog } from './video-providers';

export interface CreativeJudgeOptions {
  /** O pool do `scheduler_rw`. */
  pool: Pool;
  /** Para pedir a tarefa do Auditor (`agents.audit`), dentro da transação do passo. */
  jobs: JobQueue;
  config: CreativesConfig;
  providers: VideoProviderCatalog;
  logger?: Logger;
  clock?: () => Date;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
}

export type AdvanceResult =
  | { kind: 'ignored'; reason: 'not_found' | 'not_waiting' }
  | { kind: 'rejected_by_checks'; failed: string[] }
  | { kind: 'checked'; unknown: string[]; auditRequested: boolean }
  | { kind: 'audit_requested'; attempt: number }
  | { kind: 'audit_waiting' }
  | { kind: 'audit_gave_up'; attempts: number }
  | {
      kind: 'audited';
      verdict: 'PASS' | 'REWORK' | 'BLOCK';
      next: 'in_review' | 'approved' | 'rejected';
    };

interface Row {
  id: string;
  product_id: string;
  run_id: string | null;
  status: string;
  name: string;
  production_mode: string;
  ai_disclosure: boolean;
  provider: VideoProviderId;
  script: unknown;
  media: unknown;
  media_bytes: string | null;
  visual: unknown;
  checks: unknown;
  audit_verdict: string | null;
  correlation_id: string | null;
}

const Probe = z.looseObject({
  container: z.string(),
  durationMs: z.number(),
  width: z.number(),
  height: z.number(),
  videoCodec: z.string(),
  hasAudio: z.boolean(),
});

interface TaskRow {
  id: string;
  status: string;
  output: unknown;
  age_seconds: number;
}

export class CreativeJudge {
  readonly #pool: Pool;
  readonly #jobs: JobQueue;
  readonly #config: CreativesConfig;
  readonly #providers: VideoProviderCatalog;
  readonly #log: Logger;
  readonly #clock: () => Date;
  readonly #root: string | undefined;
  /** A primeira tentativa mais uma por pausa de `audit.retry_after_seconds`. */
  readonly #maxAttempts: number;
  /** Um vídeo só entra na varredura depois de parado por este tempo: o aviso normal tem a chance de chegar antes. */
  readonly #sweepGraceSeconds: number;

  constructor(options: CreativeJudgeOptions) {
    this.#pool = options.pool;
    this.#jobs = options.jobs;
    this.#config = options.config;
    this.#providers = options.providers;
    this.#log = options.logger ?? noopLogger;
    this.#clock = options.clock ?? (() => new Date());
    this.#root = options.root;
    this.#maxAttempts = options.config.audit.retry_after_seconds.length + 1;
    this.#sweepGraceSeconds = Math.max(60, options.config.audit.retry_after_seconds[0] ?? 0);
  }

  /** Dá ao vídeo o passo que ele espera, se há um. Idempotente. `cause`: o evento que acordou o motor, quando houve. */
  async advance(creativeId: string, cause?: string): Promise<AdvanceResult> {
    return withTransaction(this.#pool, async (tx) => {
      const { rows } = await tx.query<Row>(
        `SELECT c.id, c.product_id, c.run_id, c.status, c.name, c.production_mode, c.ai_disclosure, c.provider, c.script, c.media,
                c.media_bytes::text AS media_bytes, c.visual, c.checks, c.audit_verdict, w.correlation_id
           FROM creatives c LEFT JOIN workflow_runs w ON w.id = c.run_id
          WHERE c.id = $1
            FOR UPDATE OF c`,
        [creativeId],
      );
      const row = rows[0];
      if (!row) return { kind: 'ignored', reason: 'not_found' } as const;
      if (row.status === 'generated') return this.#check(tx, row, cause);
      if (row.status === 'checked' && row.audit_verdict === null) {
        return this.#audit(tx, row, cause);
      }
      return { kind: 'ignored', reason: 'not_waiting' } as const;
    });
  }

  /**
   * A rede de segurança dos avisos que se perderam: pede de novo o passo dos vídeos parados em `generated` ou em `checked` sem
   * veredicto (menos os que já esgotaram as tentativas do Auditor: esses esperam o dono). Só enfileira; quem anda é `advance`.
   */
  async sweep(limit = 50): Promise<number> {
    const { rows } = await this.#pool.query<{ id: string }>(
      `SELECT c.id
         FROM creatives c
        WHERE c.updated_at < now() - make_interval(secs => $1)
          AND (c.status = 'generated'
               OR (c.status = 'checked' AND c.audit_verdict IS NULL
                   AND (SELECT count(*) FROM agent_tasks t
                         WHERE t.agent = 'A5' AND t.step_id IS NULL AND t.product_id = c.product_id
                           AND t.input #>> '{job,creativeId}' = c.id::text AND t.status <> 'running'
                           AND t.created_at > now() - make_interval(hours => $3)) < $2))
        ORDER BY c.updated_at
        LIMIT $4`,
      [this.#sweepGraceSeconds, this.#maxAttempts, this.#config.audit.window_hours, limit],
    );
    for (const row of rows) {
      await this.#jobs.send(
        CREATIVE_QUEUES.advance,
        { creativeId: row.id },
        { singletonKey: `advance:${row.id}` },
      );
    }
    return rows.length;
  }

  // --- generated → checked | rejected ---------------------------------------------------------------------------------

  async #check(tx: Queryable, row: Row, cause: string | undefined): Promise<AdvanceResult> {
    // Um roteiro que não bate com o contrato nunca deveria existir (o motor de produção o gravou do brief): é defeito, e o job tenta de novo.
    const script = CreativeScript.safeParse(row.script);
    if (!script.success) {
      throw new Error(`o roteiro guardado do vídeo ${row.id} não bate com o contrato`);
    }
    const probe = Probe.safeParse(row.media);
    const intake = await lastIntake(tx, row.product_id);
    // O roteiro DESTE vídeo contra o léxico e os fatos de agora: se não dá para montar a auditoria, a checagem fica `unknown`.
    const audit = await loadCreativeAuditInput(tx, {
      productId: row.product_id,
      creativeId: row.id,
      supplierFallback: intake?.supplier ?? null,
      now: this.#clock(),
      root: this.#root,
    });
    const scriptAudit = audit.ok
      ? (() => {
          const verdict = auditCreativeVideo(audit.input, row.id);
          return {
            verdict: verdict.verdict,
            rules: [...new Set(verdict.issues.map((i) => i.check))],
          };
        })()
      : null;

    const subject: CheckSubject = {
      name: row.name,
      productionMode: row.production_mode as CheckSubject['productionMode'],
      aiDisclosure: row.ai_disclosure,
      script: script.data,
      mediaBytes: row.media_bytes === null ? 0 : Number(row.media_bytes),
      media: probe.success ? (probe.data as StoredProbe) : null,
      visual: parseVisual(row.visual),
      scriptAudit,
    };
    const checks = runChecks(subject, {
      checks: this.#config.checks,
      provider: this.#providers.get(row.provider),
    });
    const summary = summarizeChecks(checks);
    const correlationId = row.correlation_id ?? undefined;

    if (!summary.passed) {
      await tx.query(
        `UPDATE creatives
            SET status = 'rejected', rejected_by = 'checks', checks = $2::jsonb, checks_passed = false, checked_at = now()
          WHERE id = $1 AND status = 'generated'`,
        [row.id, JSON.stringify(checks)],
      );
    } else {
      await tx.query(
        `UPDATE creatives
            SET status = 'checked', checks = $2::jsonb, checks_passed = true, checked_at = now()
          WHERE id = $1 AND status = 'generated'`,
        [row.id, JSON.stringify(checks)],
      );
    }
    await emit(tx, {
      type: 'creative.checked',
      subject: { type: 'creative', id: row.id },
      actor: 'system',
      payload: { passed: summary.passed, failed: summary.failed, unknown: summary.unknown },
      ...(correlationId ? { correlationId } : {}),
      causationId: cause ?? null,
      idempotencyKey: `creative-checked:${row.id}`,
    });
    this.#log.info(
      { creativeId: row.id, failed: summary.failed, unknown: summary.unknown },
      'vídeo checado',
    );
    if (!summary.passed) return { kind: 'rejected_by_checks', failed: summary.failed };

    // O Auditor é pedido na MESMA transação: o vídeo `checked` e o pedido existem juntos ou não existem.
    await this.#requestAudit(tx, row, 1, 0);
    return { kind: 'checked', unknown: summary.unknown, auditRequested: true };
  }

  // --- checked → in_review | approved | rejected ----------------------------------------------------------------------

  async #audit(tx: Queryable, row: Row, cause: string | undefined): Promise<AdvanceResult> {
    const { rows: tasks } = await tx.query<TaskRow>(
      `SELECT id, status, output, extract(epoch FROM (now() - created_at))::float8 AS age_seconds
         FROM agent_tasks
        WHERE agent = 'A5' AND step_id IS NULL AND product_id = $1 AND input #>> '{job,creativeId}' = $2
        ORDER BY created_at DESC, id DESC`,
      [row.product_id, row.id],
    );

    // Uma tarefa que deu certo e cujo veredicto é sobre ESTE vídeo vale; uma de saída estranha conta como tentativa perdida.
    for (const task of tasks) {
      if (task.status !== 'succeeded') continue;
      const verdict = AuditVerdict.safeParse(task.output);
      if (
        verdict.success &&
        verdict.data.target.type === 'creative' &&
        verdict.data.target.ref === row.id
      ) {
        return this.#apply(tx, row, task.id, verdict.data, cause);
      }
      this.#log.warn(
        { creativeId: row.id, taskId: task.id },
        'o veredicto da tarefa não é sobre este vídeo',
      );
    }

    const staleSeconds = this.#config.audit.stale_after_minutes * 60;
    const alive = tasks.some((t) => t.status === 'running' && t.age_seconds < staleSeconds);
    if (alive) return { kind: 'audit_waiting' };

    // Nenhuma deu certo e nenhuma está viva: as que existem foram tentativas perdidas. Só as da janela contam para o limite, então
    // depois de um dia o Alfred tenta de novo sozinho (um problema longo do modelo não deixa o vídeo preso para sempre).
    const windowSeconds = this.#config.audit.window_hours * 3_600;
    const attempts = tasks.filter((t) => t.age_seconds < windowSeconds).length;
    if (attempts >= this.#maxAttempts) {
      await this.#giveUp(tx, row, attempts);
      return { kind: 'audit_gave_up', attempts };
    }
    const pause = attempts === 0 ? 0 : (this.#config.audit.retry_after_seconds[attempts - 1] ?? 0);
    await this.#requestAudit(tx, row, attempts + 1, pause);
    return { kind: 'audit_requested', attempt: attempts + 1 };
  }

  async #requestAudit(
    tx: Queryable,
    row: Row,
    attempt: number,
    delaySeconds: number,
  ): Promise<void> {
    const job: CreativeAuditJobData = CreativeAuditJob.parse({
      creativeId: row.id,
      productId: row.product_id,
      correlationId: row.correlation_id ?? uuidv7(),
    });
    await this.#jobs.send(CREATIVE_QUEUES.audit, job, {
      tx,
      singletonKey: `audit:${row.id}:${attempt}`,
      ...(delaySeconds > 0 ? { startAfterSeconds: delaySeconds } : {}),
    });
  }

  /**
   * Esgotou as tentativas da janela: o vídeo espera em `checked` (não há aresta para `failed`) e o dono é avisado UMA vez por dia
   * enquanto durar (a chave leva a data), por mais que o motor volte a olhar.
   */
  async #giveUp(tx: Queryable, row: Row, attempts: number): Promise<void> {
    await emit(tx, {
      type: 'health.degraded',
      subject: { type: 'component', id: 'creatives' },
      actor: 'system',
      payload: {
        component: 'creatives',
        detail: `O Auditor não conseguiu julgar o vídeo ${row.name} depois de ${attempts} tentativas: ele espera no Jarvis, sem gastar mais, e o Alfred tenta de novo amanhã.`,
      },
      ...(row.correlation_id ? { correlationId: row.correlation_id } : {}),
      idempotencyKey: `creative-audit-gave-up:${row.id}:${this.#clock().toISOString().slice(0, 10)}`,
    });
    this.#log.warn({ creativeId: row.id, attempts }, 'o Auditor desistiu do vídeo');
  }

  /** O veredicto vale: rejeita (REWORK e BLOCK) ou segue para a amostragem (PASS). */
  async #apply(
    tx: Queryable,
    row: Row,
    taskId: string,
    verdict: AuditVerdict,
    cause: string | undefined,
  ): Promise<AdvanceResult> {
    const correlationId = row.correlation_id ?? undefined;
    const issues = JSON.stringify(verdict.issues);
    let next: 'in_review' | 'approved' | 'rejected';

    if (verdict.verdict !== 'PASS') {
      next = 'rejected';
      await tx.query(
        `UPDATE creatives
            SET status = 'rejected', rejected_by = 'auditor', audit_task_id = $2, audit_verdict = $3,
                audit_issues = $4::jsonb, audited_at = now()
          WHERE id = $1 AND status = 'checked'`,
        [row.id, taskId, verdict.verdict, issues],
      );
    } else {
      // Duas decisões da mesma categoria andam uma depois da outra: nenhum par conta o mesmo "vigésimo vídeo".
      const category = await categoryOf(tx, row.product_id);
      await lockCategory(tx, category);
      const history = await readReviewHistory(tx, {
        creativeId: row.id,
        category,
        window: this.#config.sampling.escalate_window,
      });
      const checks = z.array(CreativeCheck).safeParse(row.checks);
      const hasUnknownCheck = !checks.success || checks.data.some((c) => c.result === 'unknown');
      const decided = decideReview(
        { creativeId: row.id, hasUnknownCheck },
        history,
        this.#config.sampling,
      );
      if (decided.kind === 'required') {
        next = 'in_review';
        await tx.query(
          `UPDATE creatives
              SET status = 'in_review', audit_task_id = $2, audit_verdict = 'PASS', audit_issues = $3::jsonb, audited_at = now(),
                  sampled = true, sample_reason = $4
            WHERE id = $1 AND status = 'checked'`,
          [row.id, taskId, issues, decided.reason],
        );
      } else {
        next = 'approved';
        await tx.query(
          `UPDATE creatives
              SET status = 'approved', audit_task_id = $2, audit_verdict = 'PASS', audit_issues = $3::jsonb, audited_at = now(),
                  sampled = false, reviewed_at = now(), reviewed_via = 'auto'
            WHERE id = $1 AND status = 'checked'`,
          [row.id, taskId, issues],
        );
      }
    }

    await emit(tx, {
      type: 'creative.audited',
      subject: { type: 'creative', id: row.id },
      actor: 'system',
      payload: { verdict: verdict.verdict, issueCount: verdict.issues.length, taskId },
      ...(correlationId ? { correlationId } : {}),
      causationId: cause ?? null,
      idempotencyKey: `creative-audited:${row.id}`,
    });
    if (next === 'approved') {
      await emit(tx, {
        type: 'creative.reviewed',
        subject: { type: 'creative', id: row.id },
        actor: 'system',
        payload: { decision: 'approved', via: 'auto', reasons: [], requiredReason: null },
        ...(correlationId ? { correlationId } : {}),
        causationId: cause ?? null,
        idempotencyKey: `creative-reviewed-auto:${row.id}`,
      });
    }
    this.#log.info({ creativeId: row.id, verdict: verdict.verdict, next }, 'vídeo auditado');
    return { kind: 'audited', verdict: verdict.verdict, next };
  }
}
