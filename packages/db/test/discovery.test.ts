/**
 * O que o banco impõe para a descoberta de produtos (M5a; ADR-044 §9; migração 0017; D-25, Q-19, G-154 a G-157):
 *   INV-001/G-154  o lote roda no processo dos agentes (a credencial de leitura do WH só existe lá): só `agents_rw` escreve;
 *                  o scheduler e a API só leem (eles DISPARAM pela fila);
 *   INV-004        o dossiê (`evidence`) é dado não confiável, guardado como JSON;
 *   INV-006        nada se apaga; o candidato é só-acréscimo e imutável; a identidade do lote não muda e um lote terminado não reabre;
 *   INV-009        os três eventos (`discovery.*`) entram no Ledger como `agent:A1`, com assunto `discovery_batch`;
 *   INV-011        quando o crédito/cota acaba, o lote fecha menor com o motivo (`short_reason`);
 *   INV-021        a matriz de privilégios decide, por tabela e por coluna, quem escreve o quê.
 */
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendEvent, dbError, expectDenied } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const roles = {
  agents: () => db.pool('agents_rw'),
  api: () => db.pool('api_rw'),
  scheduler: () => db.pool('scheduler_rw'),
  executor: () => db.pool('executor_rw'),
} as const;

const EVIDENCE = JSON.stringify({
  ad: {
    platform: 'facebook',
    profile: 'https://facebook.com/somebrand',
    creativeKind: 'video',
    summary: 'UGC: o escorredor dobra e some na gaveta',
    landingUrl: 'https://competitor.example/colander',
    daysRunning: 73,
  },
  offer: { text: 'Leve 2, pague 1', priceCents: 2990 },
  page: {
    hasVideo: true,
    imageCount: 7,
    structure: ['hero', 'benefits', 'reviews', 'faq'],
    triggers: ['scarcity', 'social_proof'],
    hasReviews: true,
    reviewCount: 2140,
    hasUpsell: true,
    hasCrossSell: false,
    copySnapshot: 'Folds flat to 1 inch.',
  },
  confidence: 'high',
  limitations: [],
});

/** Abre um lote pelo caminho legítimo (o processo dos agentes). */
async function openBatch(
  over: { trigger?: string; target?: number } = {},
): Promise<{ id: string; correlationId: string }> {
  const id = uuidv7();
  const correlationId = uuidv7();
  await roles.agents().query(
    `INSERT INTO discovery_batches (id, source, trigger_kind, target, correlation_id)
     VALUES ($1, 'winninghunter', $2, $3, $4)`,
    [id, over.trigger ?? 'weekly', over.target ?? 10, correlationId],
  );
  return { id, correlationId };
}

async function addCandidate(
  batchId: string,
  over: { status?: string; score?: number | null; urls?: string[] } = {},
): Promise<string> {
  const id = uuidv7();
  await roles.agents().query(
    `INSERT INTO discovery_candidates
       (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason)
     VALUES ($1, $2, 'winninghunter', $3, now(), 'Collapsible Silicone Colander', $4::jsonb, $5, $6, 'motivo')`,
    [
      id,
      batchId,
      over.urls ?? ['https://winninghunter.example/ad/1', 'https://competitor.example/colander'],
      EVIDENCE,
      over.score === undefined ? 82 : over.score,
      over.status ?? 'recommended',
    ],
  );
  return id;
}

describe('descoberta — o lote e seus candidatos (0017)', () => {
  it('o processo dos agentes abre, preenche e fecha um lote', async () => {
    const { id } = await openBatch();
    await addCandidate(id, { status: 'recommended' });
    await addCandidate(id, { status: 'needs_data', score: null });
    await roles
      .agents()
      .query(
        `UPDATE discovery_batches SET status = 'closed', closed_at = now(), found = 2, recommended = 1 WHERE id = $1`,
        [id],
      );
    const { rows } = await db.admin.query<{ status: string; found: number; recommended: number }>(
      `SELECT status, found, recommended FROM discovery_batches WHERE id = $1`,
      [id],
    );
    expect(rows[0]).toMatchObject({ status: 'closed', found: 2, recommended: 1 });
  });

  it('o lote fecha menor com o motivo quando o crédito acaba (INV-011)', async () => {
    const { id } = await openBatch();
    await addCandidate(id);
    await roles.agents().query(
      `UPDATE discovery_batches
         SET status = 'closed', closed_at = now(), found = 1, recommended = 1, short_reason = $2
       WHERE id = $1`,
      [id, 'crédito do plano acabou'],
    );
    const { rows } = await db.admin.query<{ short_reason: string }>(
      `SELECT short_reason FROM discovery_batches WHERE id = $1`,
      [id],
    );
    expect(rows[0]?.short_reason).toBe('crédito do plano acabou');
  });
});

describe('descoberta — INV-001/G-154: só o processo dos agentes escreve', () => {
  const insertBatch = (role: 'api' | 'scheduler' | 'executor') =>
    roles[role]().query(
      `INSERT INTO discovery_batches (id, source, trigger_kind, target, correlation_id)
       VALUES ($1, 'winninghunter', 'weekly', 10, $2)`,
      [uuidv7(), uuidv7()],
    );

  it.each(['api', 'scheduler', 'executor'] as const)('%s não abre um lote', async (role) => {
    await expectDenied(insertBatch(role));
  });

  it('api e scheduler leem (a tela e o disparo), o executor não escreve candidato', async () => {
    const { id } = await openBatch();
    await expect(
      roles.api().query(`SELECT count(*) FROM discovery_batches WHERE id = $1`, [id]),
    ).resolves.toBeTruthy();
    await expect(
      roles.scheduler().query(`SELECT count(*) FROM discovery_candidates`),
    ).resolves.toBeTruthy();
    await expectDenied(
      roles.executor().query(
        `INSERT INTO discovery_candidates
           (id, batch_id, source, source_urls, retrieved_at, title, evidence, status, reason)
         VALUES ($1, $2, 'winninghunter', ARRAY['https://x.example'], now(), 't', '{}'::jsonb, 'dismissed', 'r')`,
        [uuidv7(), id],
      ),
    );
  });
});

describe('descoberta — INV-006: imutabilidade', () => {
  it('a identidade de um lote não muda: o grant não concede UPDATE(target); o gatilho fecha a porta', async () => {
    const { id } = await openBatch({ target: 10 });
    // Camada 1 (matriz): agents_rw só tem UPDATE(status, closed_at, found, recommended, short_reason).
    expect(
      (
        await dbError(
          roles.agents().query(`UPDATE discovery_batches SET target = 20 WHERE id = $1`, [id]),
        )
      ).sqlstate,
    ).toBe('42501');
    // Camada 2 (gatilho): nem o dono do esquema muda a fonte de um lote.
    const e = await dbError(
      db.admin.query(`UPDATE discovery_batches SET source = 'outra' WHERE id = $1`, [id]),
    );
    expect(e.tag).toBe('DISCOVERY_BATCH_IMMUTABLE');
  });

  it('um lote terminado não reabre (gatilho)', async () => {
    const { id } = await openBatch();
    await roles
      .agents()
      .query(`UPDATE discovery_batches SET status = 'closed', closed_at = now() WHERE id = $1`, [
        id,
      ]);
    const e = await dbError(
      roles
        .agents()
        .query(`UPDATE discovery_batches SET status = 'open', closed_at = NULL WHERE id = $1`, [
          id,
        ]),
    );
    expect(e.tag).toBe('DISCOVERY_BATCH_TERMINAL');
  });

  it('um candidato não se edita nem se apaga (só-acréscimo)', async () => {
    const { id } = await openBatch();
    const candidateId = await addCandidate(id);
    // Camada 1 (matriz): agents_rw só INSERE candidatos.
    await expectDenied(
      roles
        .agents()
        .query(`UPDATE discovery_candidates SET reason = 'outro' WHERE id = $1`, [candidateId]),
    );
    await expectDenied(
      roles.agents().query(`DELETE FROM discovery_candidates WHERE id = $1`, [candidateId]),
    );
    // Camada 2 (gatilho): nem o dono do esquema edita ou apaga.
    const edited = await dbError(
      db.admin.query(`UPDATE discovery_candidates SET reason = 'outro' WHERE id = $1`, [
        candidateId,
      ]),
    );
    expect(edited.message).toContain('append-only');
    const deleted = await dbError(
      db.admin.query(`DELETE FROM discovery_candidates WHERE id = $1`, [candidateId]),
    );
    expect(deleted.message).toContain('append-only');
  });

  it('ninguém apaga um lote', async () => {
    const { id } = await openBatch();
    await expectDenied(roles.agents().query(`DELETE FROM discovery_batches WHERE id = $1`, [id]));
    expect(
      (await dbError(db.admin.query(`DELETE FROM discovery_batches WHERE id = $1`, [id]))).message,
    ).toContain('append-only');
  });
});

describe('descoberta — as regras de forma (CHECK)', () => {
  it('um recomendado precisa de nota', async () => {
    const { id } = await openBatch();
    const e = await dbError(addCandidate(id, { status: 'recommended', score: null }));
    expect(e.sqlstate).toBe('23514');
  });

  it('recomendados não passam dos achados', async () => {
    const { id } = await openBatch();
    const e = await dbError(
      roles
        .agents()
        .query(
          `UPDATE discovery_batches SET status = 'closed', closed_at = now(), found = 1, recommended = 2 WHERE id = $1`,
          [id],
        ),
    );
    expect(e.sqlstate).toBe('23514');
  });

  it('aberto não tem fechamento; fechado tem', async () => {
    const { id } = await openBatch();
    const e = await dbError(
      roles.agents().query(`UPDATE discovery_batches SET closed_at = now() WHERE id = $1`, [id]),
    );
    expect(e.sqlstate).toBe('23514');
  });
});

describe('descoberta — os eventos no Ledger (INV-009)', () => {
  it('os três discovery.* gravam como agent:A1, com assunto discovery_batch', async () => {
    const { id, correlationId } = await openBatch();
    const types = [
      'discovery.batch.opened',
      'discovery.candidate.found',
      'discovery.batch.closed',
    ] as const;
    for (const type of types) {
      const { seq } = await appendEvent(roles.agents(), {
        id: uuidv7(),
        type,
        subjectType: 'discovery_batch',
        subjectId: id,
        actor: 'agent:A1',
        correlationId,
        payload: EVENT_EXAMPLES[type],
      });
      expect(seq).toBeGreaterThan(0);
    }
  });

  it('o scheduler (system) não emite um evento de descoberta como agent:A1', async () => {
    await expectDenied(
      appendEvent(roles.scheduler(), {
        id: uuidv7(),
        type: 'discovery.batch.opened',
        subjectType: 'discovery_batch',
        subjectId: uuidv7(),
        actor: 'agent:A1',
        correlationId: uuidv7(),
        payload: EVENT_EXAMPLES['discovery.batch.opened'],
      }),
    );
  });
});

describe('a seleção da porta 1 (migração 0019, G-161)', () => {
  const candidateWithProduct = async (): Promise<{ candidateId: string; productId: string }> => {
    const batchId = uuidv7();
    await roles.agents().query(
      `INSERT INTO discovery_batches (id, source, trigger_kind, target, correlation_id)
       VALUES ($1, 'winninghunter', 'manual', 10, $2)`,
      [batchId, uuidv7()],
    );
    const candidateId = uuidv7();
    await roles.agents().query(
      `INSERT INTO discovery_candidates
         (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason)
       VALUES ($1, $2, 'winninghunter', ARRAY['https://competitor.example/x'], now(), 'Produto', $3::jsonb, 80, 'recommended', 'ok')`,
      [candidateId, batchId, EVIDENCE],
    );
    const productId = uuidv7();
    await roles
      .api()
      .query(
        `INSERT INTO products (id, title, stage, market, source_url) VALUES ($1, 'Produto', 'SUBMITTED', 'US', 'https://competitor.example/x')`,
        [productId],
      );
    return { candidateId, productId };
  };

  it('só a API grava a seleção; os outros papéis só leem', async () => {
    const { candidateId, productId } = await candidateWithProduct();
    await roles
      .api()
      .query(`INSERT INTO discovery_selections (candidate_id, product_id) VALUES ($1, $2)`, [
        candidateId,
        productId,
      ]);
    for (const role of [roles.agents, roles.scheduler, roles.executor]) {
      await expectDenied(
        role().query(
          `INSERT INTO discovery_selections (candidate_id, product_id) VALUES ($1, $2)`,
          [candidateId, productId],
        ),
      );
    }
    expect(
      (await roles.scheduler().query(`SELECT count(*)::int AS n FROM discovery_selections`)).rows[0]
        .n,
    ).toBeGreaterThanOrEqual(1);
  });

  it('um candidato vira no máximo um produto, e um produto vem de no máximo um candidato', async () => {
    const first = await candidateWithProduct();
    const second = await candidateWithProduct();
    await roles
      .api()
      .query(`INSERT INTO discovery_selections (candidate_id, product_id) VALUES ($1, $2)`, [
        first.candidateId,
        first.productId,
      ]);
    // o mesmo candidato com outro produto
    await expect(
      roles
        .api()
        .query(`INSERT INTO discovery_selections (candidate_id, product_id) VALUES ($1, $2)`, [
          first.candidateId,
          second.productId,
        ]),
    ).rejects.toMatchObject({ code: '23505' });
    // outro candidato com o mesmo produto
    await expect(
      roles
        .api()
        .query(`INSERT INTO discovery_selections (candidate_id, product_id) VALUES ($1, $2)`, [
          second.candidateId,
          first.productId,
        ]),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('a seleção não se altera nem se apaga (INV-006), nem pelo administrador', async () => {
    const { candidateId, productId } = await candidateWithProduct();
    await roles
      .api()
      .query(`INSERT INTO discovery_selections (candidate_id, product_id) VALUES ($1, $2)`, [
        candidateId,
        productId,
      ]);
    await expectDenied(
      roles
        .api()
        .query(`UPDATE discovery_selections SET selected_at = now() WHERE candidate_id = $1`, [
          candidateId,
        ]),
    );
    await expectDenied(
      roles.api().query(`DELETE FROM discovery_selections WHERE candidate_id = $1`, [candidateId]),
    );
    await expect(
      db.admin.query(`DELETE FROM discovery_selections WHERE candidate_id = $1`, [candidateId]),
    ).rejects.toBeTruthy();
    await expect(db.admin.query(`TRUNCATE discovery_selections`)).rejects.toBeTruthy();
  });
});
