/**
 * O que o banco impõe para os ativos da página (M5b; migração 0020; ADR-046; T-532):
 *   INV-001  só o motor do scheduler cria; o X5 (executor) gera e guarda o arquivo; a API e os agentes só leem;
 *   INV-006  nada se apaga; o arquivo e o custo são gravados uma vez só; o roteiro e a referência não mudam;
 *   INV-010  custo em micro-dólares inteiros;
 *   INV-011  um ativo que existe tem arquivo, hash, tamanho, tipo, medidas, custo e instante; sem proposta não há pedido;
 *   INV-021  a matriz de privilégios decide, por coluna, quem escreve o quê.
 * E as arestas do estado: a tabela do contrato e a função SQL dizem a mesma coisa.
 */
import { PAGE_ASSET_ACTORS, PAGE_ASSET_STATUSES, PAGE_ASSET_TRANSITIONS } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectDenied, seedProposal } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const roles = {
  scheduler: () => db.pool('scheduler_rw'),
  executor: () => db.pool('executor_rw'),
  api: () => db.pool('api_rw'),
  agents: () => db.pool('agents_rw'),
} as const;

const SHA = 'a'.repeat(64);

async function newBase(): Promise<{ productId: string; copyId: string }> {
  const productId = uuidv7();
  await db.admin.query(
    `INSERT INTO products (id, title, stage, market, source_url) VALUES ($1, 'P', 'SUBMITTED', 'US', $2)`,
    [productId, `https://supplier.example/${productId}`],
  );
  const copyId = uuidv7();
  await db.admin.query(
    `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
     VALUES ($1, $2, 'copy', 1, 'draft', '{}'::jsonb, $3)`,
    [copyId, productId, 'c'.repeat(64)],
  );
  return { productId, copyId };
}

async function plan(
  base: { productId: string; copyId: string },
  slot = 'v1',
  as: keyof typeof roles | 'admin' = 'scheduler',
): Promise<string> {
  const id = uuidv7();
  const client = as === 'admin' ? db.admin : roles[as]();
  await client.query(
    `INSERT INTO page_assets
       (id, product_id, copy_artifact_id, slot, kind, section, purpose, width, height, alt, fact_ids, reference_url, reference_role,
        provider, estimate_usd_micros, client_ref)
     VALUES ($1, $2, $3, $4, 'image', 'visual_proof', 'p', 1200, 1200, 'alt', ARRAY[$5]::uuid[], 'https://supplier.example/img.jpg',
             'in_scale', 'fake', 40000, $6)`,
    [id, base.productId, base.copyId, slot, uuidv7(), `ref-${id}`],
  );
  return id;
}

const statusOf = async (id: string): Promise<string> =>
  (await db.admin.query<{ status: string }>('SELECT status FROM page_assets WHERE id = $1', [id]))
    .rows[0]?.status as string;

async function toRequested(id: string): Promise<void> {
  const proposalId = await seedProposal(db.admin, { id: uuidv7(), actionType: 'image.generate' });
  await roles
    .scheduler()
    .query(`UPDATE page_assets SET status = 'requested', proposal_id = $2 WHERE id = $1`, [
      id,
      proposalId,
    ]);
}

const generate = (id: string, as: keyof typeof roles = 'executor') =>
  roles[as]().query(
    `UPDATE page_assets SET status = 'generated', media_uri = 'r2://b/k', media_sha256 = $2, media_bytes = 900,
       media_type = 'image/png', media_width = 1200, media_height = 1200, cost_usd_micros = 40000, generated_at = now()
     WHERE id = $1`,
    [id, SHA],
  );

describe('as arestas do estado', () => {
  it('a tabela do contrato e a função SQL dizem a mesma coisa, em todos os pares', async () => {
    for (const from of PAGE_ASSET_STATUSES) {
      for (const to of PAGE_ASSET_STATUSES) {
        for (const by of PAGE_ASSET_ACTORS) {
          const expected = PAGE_ASSET_TRANSITIONS.some(
            (t) => t.from === from && t.to === to && t.by === by,
          );
          const { rows } = await db.admin.query<{ ok: boolean }>(
            'SELECT page_asset_transition_ok($1, $2, $3) AS ok',
            [from, to, by],
          );
          expect(rows[0]?.ok, `${from} → ${to} por ${by}`).toBe(expected);
        }
      }
    }
  });
});

describe('quem cria e o que nasce', () => {
  it('só o motor do scheduler cria ativos; a API, o executor e os agentes são negados', async () => {
    const base = await newBase();
    const id = await plan(base);
    expect(await statusOf(id)).toBe('planned');
    for (const as of ['api', 'executor', 'agents'] as const) {
      await expectDenied(plan(base, 'v2', as));
    }
  });

  it('nasce `planned`, sem proposta, sem arquivo e sem custo, até para o dono do esquema', async () => {
    const base = await newBase();
    await expect(
      db.admin.query(
        `INSERT INTO page_assets
           (id, product_id, copy_artifact_id, slot, kind, section, purpose, width, height, alt, fact_ids, reference_url, reference_role,
            provider, estimate_usd_micros, client_ref, status)
         VALUES ($1, $2, $3, 'v1', 'image', 's', 'p', 1200, 1200, 'a', ARRAY[$4]::uuid[], 'https://x.example/i.jpg', 'detail', 'fake', 1, $5, 'approved')`,
        [uuidv7(), base.productId, base.copyId, uuidv7(), `ref-${uuidv7()}`],
      ),
    ).rejects.toThrow();
  });

  it('um slot por execução e uma referência de cliente por ativo', async () => {
    const base = await newBase();
    await db.admin.query(
      `INSERT INTO playbook_versions (playbook_id, hash, version, definition)
       VALUES ('PLB-SALES-001', $1, '1.2.0', '{"steps":[]}') ON CONFLICT DO NOTHING`,
      ['b'.repeat(64)],
    );
    const run = uuidv7();
    await db.admin.query(
      `INSERT INTO workflow_runs (id, playbook_id, playbook_version, playbook_hash, subject_type, subject_id, state, correlation_id)
       VALUES ($1, 'PLB-SALES-001', '1.2.0', $2, 'product', $3, 'running', $4)`,
      [run, 'b'.repeat(64), base.productId, uuidv7()],
    );
    const add = (slot: string, ref: string) =>
      roles.scheduler().query(
        `INSERT INTO page_assets
           (id, product_id, run_id, copy_artifact_id, slot, kind, section, purpose, width, height, alt, fact_ids, reference_url,
            reference_role, provider, estimate_usd_micros, client_ref)
         VALUES ($1, $2, $3, $4, $5, 'image', 's', 'p', 1200, 1200, 'a', ARRAY[$6]::uuid[], 'https://x.example/i.jpg', 'detail', 'fake', 1, $7)`,
        [uuidv7(), base.productId, run, base.copyId, slot, uuidv7(), ref],
      );
    await add('v1', 'ref-a');
    await expect(add('v1', 'ref-b')).rejects.toMatchObject({ code: '23505' });
    await expect(add('v2', 'ref-a')).rejects.toMatchObject({ code: '23505' });
  });

  it('SVG e tipos fora da lista não existem como ativo (INV-004)', async () => {
    const base = await newBase();
    const id = await plan(base);
    await toRequested(id);
    await roles
      .executor()
      .query(`UPDATE page_assets SET status = 'generating' WHERE id = $1`, [id]);
    await expect(
      roles.executor().query(
        `UPDATE page_assets SET status = 'generated', media_uri = 'r2://b/k', media_sha256 = $2, media_bytes = 9, media_type = 'image/svg+xml',
             media_width = 10, media_height = 10, cost_usd_micros = 1, generated_at = now() WHERE id = $1`,
        [id, SHA],
      ),
    ).rejects.toThrow();
  });
});

describe('o caminho do estado, quem pode cada passo', () => {
  it('requested pelo scheduler com proposta; generating e generated pelo executor com o arquivo e o custo; approved pelo scheduler', async () => {
    const base = await newBase();
    const id = await plan(base);
    // sem proposta, não vira `requested`
    await expect(
      roles.scheduler().query(`UPDATE page_assets SET status = 'requested' WHERE id = $1`, [id]),
    ).rejects.toThrow();
    await toRequested(id);
    // o scheduler não gera, o executor não pede
    await expect(
      roles.scheduler().query(`UPDATE page_assets SET status = 'generating' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23000' });
    await roles
      .executor()
      .query(`UPDATE page_assets SET status = 'generating' WHERE id = $1`, [id]);
    // `generated` sem arquivo é recusado (o ativo que existe tem tudo)
    await expect(
      roles.executor().query(`UPDATE page_assets SET status = 'generated' WHERE id = $1`, [id]),
    ).rejects.toThrow();
    await generate(id);
    expect(await statusOf(id)).toBe('generated');
    // quem decide a porta é o scheduler
    await expect(
      roles.executor().query(`UPDATE page_assets SET status = 'approved' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23000' });
    await roles
      .scheduler()
      .query(`UPDATE page_assets SET status = 'approved', decided_at = now() WHERE id = $1`, [id]);
    expect(await statusOf(id)).toBe('approved');
  });

  it('o arquivo e o custo são gravados uma vez só; o roteiro e a referência não mudam; a API e os agentes não escrevem', async () => {
    const base = await newBase();
    const id = await plan(base);
    await toRequested(id);
    await roles
      .executor()
      .query(`UPDATE page_assets SET status = 'generating' WHERE id = $1`, [id]);
    await generate(id);
    await expect(
      roles
        .executor()
        .query(`UPDATE page_assets SET media_sha256 = $2 WHERE id = $1`, [id, 'b'.repeat(64)]),
    ).rejects.toThrow();
    await expect(
      roles.executor().query(`UPDATE page_assets SET cost_usd_micros = 1 WHERE id = $1`, [id]),
    ).rejects.toThrow();
    await expect(
      db.admin.query(
        `UPDATE page_assets SET reference_url = 'https://outra.example/x.jpg' WHERE id = $1`,
        [id],
      ),
    ).rejects.toThrow();
    await expect(
      db.admin.query(`UPDATE page_assets SET alt = 'outro texto' WHERE id = $1`, [id]),
    ).rejects.toThrow();
    for (const as of ['api', 'agents'] as const) {
      await expectDenied(
        roles[as]().query(`UPDATE page_assets SET status = 'cancelled' WHERE id = $1`, [id]),
      );
    }
  });

  it('nada se apaga, nem pelo administrador (INV-006)', async () => {
    const base = await newBase();
    const id = await plan(base);
    await expectDenied(roles.scheduler().query(`DELETE FROM page_assets WHERE id = $1`, [id]));
    await expect(db.admin.query(`DELETE FROM page_assets WHERE id = $1`, [id])).rejects.toThrow();
    await expect(db.admin.query(`TRUNCATE page_assets`)).rejects.toThrow();
  });
});
