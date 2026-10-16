/**
 * O que o banco impõe para os criativos (M5; ADR-041; migração 0015; G-114):
 *   INV-001  cada processo escreve só as suas colunas e só faz as suas transições (o motor julga, o X5 gera, o dono revisa);
 *   INV-006  nada se apaga e o arquivo de um vídeo é gravado uma vez só;
 *   INV-009  o histórico das decisões do dono é só-acréscimo;
 *   INV-010  dinheiro é micro-dólar inteiro;
 *   INV-011  o motor não passa adiante o que não passou nas checagens nem no Auditor;
 *   INV-021  a matriz de privilégios decide, por tabela, por papel e por coluna, quem escreve o quê.
 */
import { CREATIVE_STATUSES as CONTRACT_STATUSES, CREATIVE_TRANSITIONS } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CREATIVE_STATUSES } from '../src/schema';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { dbError, expectDenied, seedProposal } from './helpers';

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
type Actor = keyof typeof roles;

const SHA = 'a'.repeat(64);
const MEDIA_JSON = JSON.stringify({
  container: 'mp4',
  durationMs: 15_000,
  width: 720,
  height: 1280,
  videoCodec: 'avc1',
  hasAudio: true,
});

let productSeq = 0;
async function newProduct(): Promise<{ productId: string; briefId: string }> {
  const productId = uuidv7();
  const briefId = uuidv7();
  productSeq += 1;
  await db.admin.query(`INSERT INTO products (id, title, stage) VALUES ($1, $2, 'PUBLISHED')`, [
    productId,
    `Produto ${productSeq}`,
  ]);
  await db.admin.query(
    `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
     VALUES ($1, $2, 'creative_brief', 1, 'audited', '{"sprint_id":"s1"}', 'h')`,
    [briefId, productId],
  );
  return { productId, briefId };
}

interface NewCreative {
  productId: string;
  briefId: string;
  concept?: string;
  hook?: string;
  variant?: number;
  mode?: 'REAL_UGC' | 'AI_PRESENTER_DEMO' | 'PRODUCT_DEMO';
}

/** Insere um vídeo `planned` pelo caminho legítimo (o motor do scheduler). */
async function plan(over: NewCreative, as: Actor = 'scheduler'): Promise<string> {
  const id = uuidv7();
  const concept = over.concept ?? 'c1';
  const hook = over.hook ?? 'h1';
  const variant = over.variant ?? 1;
  await roles[as]().query(
    `INSERT INTO creatives (id, product_id, brief_artifact_id, sprint_id, concept_id, hook_id, variant, name,
        angle, format, persona, setting, proof_type, production_mode, ai_generated, ai_disclosure, script, provider,
        estimate_usd_micros, client_ref)
     VALUES ($1, $2, $3, 's1', $4, $5, $6, $7, 'organization', 'spoken ugc', 'busy mom', 'kitchen', 'live demo', $8, true, true,
        '{"beats":[]}', 'fake', 1260000, $9)`,
    [
      id,
      over.productId,
      over.briefId,
      concept,
      hook,
      variant,
      `p${productSeq}_${concept}_${hook}_v${variant}_${id.slice(-6)}`,
      over.mode ?? 'PRODUCT_DEMO',
      `ref-${id}`,
    ],
  );
  return id;
}

/** Leva um vídeo, pelo caminho do sistema, até um estado (cada passo como o papel que o cumpre). */
async function walk(id: string, productId: string, path: string[]): Promise<void> {
  for (const to of path) {
    switch (to) {
      case 'requested': {
        const proposal = await seedProposal(db.admin, {
          id: uuidv7(),
          actionType: 'video.generate',
        });
        await roles
          .scheduler()
          .query(`UPDATE creatives SET status = 'requested', proposal_id = $2 WHERE id = $1`, [
            id,
            proposal,
          ]);
        break;
      }
      case 'generating':
        await roles
          .executor()
          .query(
            `UPDATE creatives SET status = 'generating', provider_state = 'submitting', submit_started_at = now() WHERE id = $1`,
            [id],
          );
        break;
      case 'generated':
        await roles.executor().query(
          `UPDATE creatives SET status = 'generated', provider_state = 'succeeded', generated_at = now(), cost_usd_micros = 1260000,
              media_uri = $2, media_sha256 = $3, media_bytes = 123456, media_type = 'video/mp4', media = $4::jsonb
            WHERE id = $1`,
          [id, `creatives/${productId}/${id}/${SHA}.mp4`, SHA, MEDIA_JSON],
        );
        break;
      case 'checked':
        await roles.scheduler().query(
          `UPDATE creatives SET status = 'checked', checks = '[{"id":"CK-ASPECT","result":"pass","detail":"9:16"}]'::jsonb,
              checks_passed = true, checked_at = now() WHERE id = $1`,
          [id],
        );
        break;
      case 'in_review':
        await roles.scheduler().query(
          `UPDATE creatives SET status = 'in_review', audit_verdict = 'PASS', audited_at = now(), sampled = true, sample_reason = 'sampled'
            WHERE id = $1`,
          [id],
        );
        break;
      default:
        throw new Error(`caminho desconhecido: ${to}`);
    }
  }
}

const status = async (id: string): Promise<string> =>
  (
    (await db.admin.query<{ status: string }>('SELECT status FROM creatives WHERE id = $1', [id]))
      .rows[0] as { status: string }
  ).status;

describe('o vocabulário do banco é o dos contratos', () => {
  it('os estados do esquema (Drizzle), do CHECK e de @homefy/contracts são os mesmos, na mesma ordem', async () => {
    expect([...CREATIVE_STATUSES]).toEqual([...CONTRACT_STATUSES]);
    const { rows } = await db.admin.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'creatives'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%generating%' LIMIT 1`,
    );
    for (const s of CONTRACT_STATUSES) expect(rows[0]?.def, s).toContain(`'${s}'`);
  });

  it('a tabela de arestas do SQL é a de @homefy/contracts: todos os pares de estados, para cada papel', async () => {
    const actors = ['scheduler', 'executor', 'api'] as const;
    for (const from of CONTRACT_STATUSES) {
      for (const to of CONTRACT_STATUSES) {
        for (const by of actors) {
          const expected = CREATIVE_TRANSITIONS.some(
            (t) => t.from === from && t.to === to && t.by === by,
          );
          const { rows } = await db.admin.query<{ ok: boolean }>(
            'SELECT creative_transition_ok($1, $2, $3) AS ok',
            [from, to, by],
          );
          expect(rows[0]?.ok, `${from} → ${to} por ${by}`).toBe(expected);
        }
      }
    }
  });
});

describe('quem cria e o que nasce', () => {
  it('só o motor do scheduler cria vídeos; a API, o executor e os agentes são negados', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    expect(await status(id)).toBe('planned');
    for (const as of ['api', 'executor', 'agents'] as const) {
      await expectDenied(plan({ productId, briefId, concept: 'c2' }, as));
    }
  });

  it('o vídeo nasce `planned`, sem proposta, sem arquivo, sem custo e sem julgamento (até para o dono do esquema)', async () => {
    const { productId, briefId } = await newProduct();
    const proposal = await seedProposal(db.admin, { id: uuidv7(), actionType: 'video.generate' });
    const insertWith = (extra: string, value: string, n: number) => {
      const id = uuidv7();
      return db.admin.query(
        `INSERT INTO creatives (id, product_id, brief_artifact_id, sprint_id, concept_id, hook_id, name, angle, format, persona,
            setting, proof_type, production_mode, ai_generated, ai_disclosure, script, provider, estimate_usd_micros, client_ref, ${extra})
         VALUES ($1, $2, $3, 's1', 'c${n}', 'h1', $4, 'a', 'f', 'p', 's', 'pt', 'PRODUCT_DEMO', true, true, '{}', 'fake', 1, $5, ${value})`,
        [id, productId, briefId, `n-${id}`, `r-${id}`],
      );
    };
    const cases: [string, string][] = [
      ['status', `'approved'`],
      ['provider_state', `'submitted'`],
      ['cost_usd_micros', '1'],
      ['ai_label_applied', 'true'],
      ['resumes', '1'],
      ['audit_verdict', `'PASS'`],
    ];
    for (const [n, [column, value]] of cases.entries()) {
      const error = await dbError(insertWith(column, value, n + 1));
      expect(error.tag, column).toBe('CREATIVE_BAD_INITIAL_STATE');
    }
    // `proposal_id` preenchido também não vale no nascimento (a proposta nasce depois, pela aresta planned → requested).
    const withProposal = await dbError(insertWith('proposal_id', `'${proposal}'`, 7));
    expect(withProposal.tag).toBe('CREATIVE_BAD_INITIAL_STATE');
  });

  it('o mesmo par conceito × gancho × versão não nasce duas vezes; o nome e a referência do provedor são únicos', async () => {
    const { productId, briefId } = await newProduct();
    await plan({ productId, briefId });
    const error = await dbError(plan({ productId, briefId }));
    expect(error.sqlstate).toBe('23505');
    // outra versão do mesmo par é outro vídeo (a segunda tomada, ou o outro provedor do bake-off)
    await plan({ productId, briefId, variant: 2 });
  });

  it('um criador real (REAL_UGC) nunca é gerado: só fica planejado ou cancelado, nunca pedido ao provedor (G-103)', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId, mode: 'REAL_UGC' });
    const proposal = await seedProposal(db.admin, { id: uuidv7(), actionType: 'video.generate' });
    const error = await dbError(
      roles
        .scheduler()
        .query(`UPDATE creatives SET status = 'requested', proposal_id = $2 WHERE id = $1`, [
          id,
          proposal,
        ]),
    );
    expect(error.sqlstate).toBe('23514');
    await roles
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'cancelled', failure_code = 'needs_real_creator', failure_message = 'Este conceito pede um criador real.' WHERE id = $1`,
        [id],
      );
    expect(await status(id)).toBe('cancelled');
  });
});

describe('cada papel escreve só as suas colunas', () => {
  it('o executor não escreve o julgamento nem a revisão; o motor não escreve o arquivo nem o custo; a API não escreve a produção', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    await walk(id, productId, ['requested', 'generating', 'generated']);

    await expectDenied(
      roles.executor().query(`UPDATE creatives SET checks_passed = true WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles.executor().query(`UPDATE creatives SET audit_verdict = 'PASS' WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles
        .executor()
        .query(`UPDATE creatives SET review_decision = 'approve' WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles.executor().query(`UPDATE creatives SET ai_label_applied = true WHERE id = $1`, [id]),
    );

    await expectDenied(
      roles.scheduler().query(`UPDATE creatives SET media_uri = 'x' WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles.scheduler().query(`UPDATE creatives SET cost_usd_micros = 0 WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles.scheduler().query(`UPDATE creatives SET provider_job_id = 'x' WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles
        .scheduler()
        .query(`UPDATE creatives SET review_decision = 'approve' WHERE id = $1`, [id]),
    );

    await expectDenied(
      roles.api().query(`UPDATE creatives SET cost_usd_micros = 0 WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles.api().query(`UPDATE creatives SET checks_passed = true WHERE id = $1`, [id]),
    );
    await expectDenied(
      roles.api().query(`UPDATE creatives SET provider = 'veo' WHERE id = $1`, [id]),
    );

    // os agentes só leem
    await roles.agents().query('SELECT id, script FROM creatives WHERE id = $1', [id]);
    await expectDenied(
      roles.agents().query(`UPDATE creatives SET status = 'rejected' WHERE id = $1`, [id]),
    );
  });

  it('o executor lê o gasto e grava o custo do vídeo no cost_ledger (que ninguém altera nem apaga); o motor não grava custo', async () => {
    const id = uuidv7();
    await roles.executor().query(
      `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros, ref_type, ref_id)
       VALUES ($1, 'kling', 'video', 15, 1260000, 'creative', $2)`,
      [id, uuidv7()],
    );
    const { rows } = await roles
      .executor()
      .query('SELECT cost_usd_micros FROM cost_ledger WHERE id = $1', [id]);
    expect(rows).toHaveLength(1);
    await expectDenied(
      roles.executor().query(`UPDATE cost_ledger SET cost_usd_micros = 0 WHERE id = $1`, [id]),
    );
    await expectDenied(roles.executor().query(`DELETE FROM cost_ledger WHERE id = $1`, [id]));
    await expectDenied(
      roles
        .scheduler()
        .query(
          `INSERT INTO cost_ledger (id, provider, kind, cost_usd_micros) VALUES ($1, 'kling', 'video', 1)`,
          [uuidv7()],
        ),
    );
  });

  it('nada se apaga (INV-006): nem o papel que escreve, nem o dono do esquema', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    for (const as of ['scheduler', 'executor', 'api'] as const) {
      await expectDenied(roles[as]().query('DELETE FROM creatives WHERE id = $1', [id]));
    }
    await expect(db.admin.query('DELETE FROM creatives WHERE id = $1', [id])).rejects.toThrow();
    await expect(db.admin.query('TRUNCATE creatives CASCADE')).rejects.toThrow();
  });
});

describe('as transições: cada papel só cumpre as suas', () => {
  it('o caminho feliz passa, cada passo pelo papel que o cumpre, até a revisão do dono', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    await walk(id, productId, ['requested', 'generating', 'generated', 'checked', 'in_review']);
    await roles
      .api()
      .query(
        `UPDATE creatives SET status = 'approved', review_decision = 'approve', reviewed_at = now(), reviewed_via = 'owner' WHERE id = $1`,
        [id],
      );
    expect(await status(id)).toBe('approved');
  });

  it('o papel errado é recusado com a etiqueta do gatilho: o motor não gera, o executor não julga, a API não aprova o que não foi à revisão', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    const proposal = await seedProposal(db.admin, { id: uuidv7(), actionType: 'video.generate' });
    await roles
      .scheduler()
      .query(`UPDATE creatives SET status = 'requested', proposal_id = $2 WHERE id = $1`, [
        id,
        proposal,
      ]);

    expect(
      (
        await dbError(
          roles.scheduler().query(`UPDATE creatives SET status = 'generating' WHERE id = $1`, [id]),
        )
      ).tag,
    ).toBe('CREATIVE_BAD_TRANSITION');
    expect(
      (
        await dbError(
          roles.api().query(`UPDATE creatives SET status = 'generating' WHERE id = $1`, [id]),
        )
      ).tag,
    ).toBe('CREATIVE_BAD_TRANSITION');
    await walk(id, productId, ['generating', 'generated']);
    expect(
      (
        await dbError(
          roles.executor().query(`UPDATE creatives SET status = 'checked' WHERE id = $1`, [id]),
        )
      ).tag,
    ).toBe('CREATIVE_BAD_TRANSITION');
    expect(
      (
        await dbError(
          roles.api().query(`UPDATE creatives SET status = 'approved' WHERE id = $1`, [id]),
        )
      ).tag,
    ).toBe('CREATIVE_BAD_TRANSITION');
  });

  it('estados finais não andam: failed, denied e cancelled', async () => {
    const { productId, briefId } = await newProduct();
    const failed = await plan({ productId, briefId });
    await roles
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'failed', failure_code = 'provider_not_licensed', failure_message = 'sem licença' WHERE id = $1`,
        [failed],
      );
    for (const to of ['planned', 'requested', 'generating', 'approved']) {
      for (const as of ['scheduler', 'executor', 'api'] as const) {
        const error = await dbError(
          roles[as]().query(`UPDATE creatives SET status = $2 WHERE id = $1`, [failed, to]),
        );
        expect(error.tag, `${as} → ${to}`).toBe('CREATIVE_BAD_TRANSITION');
      }
    }
    expect(await status(failed)).toBe('failed');
  });

  it('o vídeo falho precisa dizer por quê (código e frase)', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    const error = await dbError(
      roles.scheduler().query(`UPDATE creatives SET status = 'failed' WHERE id = $1`, [id]),
    );
    expect(error.sqlstate).toBe('23514');
  });
});

describe('o motor não passa adiante o que não passou (INV-011)', () => {
  async function generated(): Promise<{ id: string; productId: string }> {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    await walk(id, productId, ['requested', 'generating', 'generated']);
    return { id, productId };
  }

  it('checked só com as checagens todas passadas; rejeitar na checagem exige checks_passed falso e rejected_by checks', async () => {
    const { id } = await generated();
    const noChecks = await dbError(
      roles
        .scheduler()
        .query(
          `UPDATE creatives SET status = 'checked', checks = '[]'::jsonb, checks_passed = false, checked_at = now() WHERE id = $1`,
          [id],
        ),
    );
    expect(noChecks.tag).toBe('CREATIVE_UNCHECKED');
    const wrongWho = await dbError(
      roles
        .scheduler()
        .query(
          `UPDATE creatives SET status = 'rejected', rejected_by = 'auditor', checks = '[]'::jsonb, checks_passed = false, checked_at = now() WHERE id = $1`,
          [id],
        ),
    );
    expect(wrongWho.tag).toBe('CREATIVE_BAD_REJECTION');
    await roles.scheduler().query(
      `UPDATE creatives SET status = 'rejected', rejected_by = 'checks', checks = '[{"id":"CK-ASPECT","result":"fail","detail":"16:9"}]'::jsonb,
          checks_passed = false, checked_at = now() WHERE id = $1`,
      [id],
    );
    expect(await status(id)).toBe('rejected');
  });

  it('in_review e approved (sem amostra) exigem PASS do Auditor; REWORK e BLOCK só levam à rejeição, por rejected_by auditor', async () => {
    const { id, productId } = await generated();
    await walk(id, productId, ['checked']);
    for (const to of ['in_review', 'approved']) {
      const error = await dbError(
        roles
          .scheduler()
          .query(
            `UPDATE creatives SET status = $2, audit_verdict = 'BLOCK', audited_at = now(), reviewed_at = now(), reviewed_via = 'auto' WHERE id = $1`,
            [id, to],
          ),
      );
      expect(error.tag, to).toBe('CREATIVE_UNAUDITED');
    }
    const passRejected = await dbError(
      roles
        .scheduler()
        .query(
          `UPDATE creatives SET status = 'rejected', rejected_by = 'auditor', audit_verdict = 'PASS', audited_at = now() WHERE id = $1`,
          [id],
        ),
    );
    expect(passRejected.tag).toBe('CREATIVE_BAD_REJECTION');
    await roles
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'rejected', rejected_by = 'auditor', audit_verdict = 'BLOCK', audited_at = now() WHERE id = $1`,
        [id],
      );
    expect(await status(id)).toBe('rejected');
  });

  it('a aprovação sem amostra é do motor e fica marcada como automática', async () => {
    const { id, productId } = await generated();
    await walk(id, productId, ['checked']);
    await roles
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'approved', audit_verdict = 'PASS', audited_at = now(), sampled = false, reviewed_at = now(), reviewed_via = 'auto' WHERE id = $1`,
        [id],
      );
    const { rows } = await db.admin.query<{ reviewed_via: string; review_decision: string | null }>(
      'SELECT reviewed_via, review_decision FROM creatives WHERE id = $1',
      [id],
    );
    expect(rows[0]).toEqual({ reviewed_via: 'auto', review_decision: null });
  });

  it('o recurso: só o veredicto do Auditor admite; leva à revisão sem mudar o veredicto, e a rejeição do dono leva rejected_by owner', async () => {
    const { id, productId } = await generated();
    await walk(id, productId, ['checked']);
    await roles
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'rejected', rejected_by = 'auditor', audit_verdict = 'REWORK', audited_at = now() WHERE id = $1`,
        [id],
      );
    await roles
      .api()
      .query(
        `UPDATE creatives SET status = 'in_review', rejected_by = NULL, review_decision = 'appeal' WHERE id = $1`,
        [id],
      );
    const { rows } = await db.admin.query<{ audit_verdict: string; status: string }>(
      'SELECT audit_verdict, status FROM creatives WHERE id = $1',
      [id],
    );
    expect(rows[0]).toEqual({ audit_verdict: 'REWORK', status: 'in_review' });

    const wrong = await dbError(
      roles
        .api()
        .query(`UPDATE creatives SET status = 'rejected', rejected_by = 'auditor' WHERE id = $1`, [
          id,
        ]),
    );
    expect(wrong.tag).toBe('CREATIVE_BAD_REJECTION');
    await roles.api().query(
      `UPDATE creatives SET status = 'rejected', rejected_by = 'owner', review_decision = 'reject', review_reasons = ARRAY['claim'],
          reviewed_at = now(), reviewed_via = 'owner' WHERE id = $1`,
      [id],
    );

    // Quem foi rejeitado pelas checagens (objetivas) ou pelo próprio dono não tem recurso.
    const objective = await generated();
    await roles
      .scheduler()
      .query(
        `UPDATE creatives SET status = 'rejected', rejected_by = 'checks', checks = '[]'::jsonb, checks_passed = false, checked_at = now() WHERE id = $1`,
        [objective.id],
      );
    const noAppeal = await dbError(
      roles
        .api()
        .query(`UPDATE creatives SET status = 'in_review', rejected_by = NULL WHERE id = $1`, [
          objective.id,
        ]),
    );
    expect(noAppeal.tag).toBe('CREATIVE_APPEAL_NOT_ALLOWED');
  });
});

describe('o que foi pedido e o que foi gerado não mudam (INV-006)', () => {
  it('o roteiro, o provedor, a estimativa e a referência do provedor são imutáveis, até para o dono do esquema', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    for (const set of [
      `script = '{"outro":1}'`,
      `provider = 'veo'`,
      'estimate_usd_micros = 1',
      `client_ref = 'outra'`,
      `name = 'outro'`,
      `concept_id = 'c7'`,
    ]) {
      expect(
        (await dbError(db.admin.query(`UPDATE creatives SET ${set} WHERE id = $1`, [id]))).tag,
        set,
      ).toBe('CREATIVE_IMMUTABLE');
    }
  });

  it('o arquivo e o custo são gravados uma vez só; o job do provedor e o instante do envio também', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    await walk(id, productId, ['requested', 'generating']);
    await roles
      .executor()
      .query(
        `UPDATE creatives SET provider_state = 'submitted', provider_job_id = 'job-1', submitted_at = now() WHERE id = $1`,
        [id],
      );
    expect(
      (
        await dbError(
          roles
            .executor()
            .query(`UPDATE creatives SET provider_job_id = 'job-2' WHERE id = $1`, [id]),
        )
      ).tag,
    ).toBe('CREATIVE_IMMUTABLE');
    expect(
      (
        await dbError(
          roles
            .executor()
            .query(
              `UPDATE creatives SET submit_started_at = now() + interval '1 minute' WHERE id = $1`,
              [id],
            ),
        )
      ).tag,
    ).toBe('CREATIVE_IMMUTABLE');
    await walk(id, productId, ['generated']);
    for (const set of [
      `media_uri = 'outro'`,
      `media_sha256 = '${'b'.repeat(64)}'`,
      'media_bytes = 1',
      'cost_usd_micros = 0',
    ]) {
      expect(
        (await dbError(roles.executor().query(`UPDATE creatives SET ${set} WHERE id = $1`, [id])))
          .tag,
        set,
      ).toBe('CREATIVE_MEDIA_IMMUTABLE');
    }
  });

  it('o estado do provedor só anda para a frente, as retomadas só aumentam e o rótulo de IA só liga', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    await walk(id, productId, ['requested', 'generating']);
    await roles
      .executor()
      .query(`UPDATE creatives SET provider_state = 'submitted', resumes = 2 WHERE id = $1`, [id]);
    expect(
      (
        await dbError(
          roles
            .executor()
            .query(`UPDATE creatives SET provider_state = 'submitting' WHERE id = $1`, [id]),
        )
      ).tag,
    ).toBe('CREATIVE_PROVIDER_STATE_BACKWARDS');
    expect(
      (
        await dbError(
          roles.executor().query(`UPDATE creatives SET resumes = 1 WHERE id = $1`, [id]),
        )
      ).tag,
    ).toBe('CREATIVE_RESUMES_DECREASE');
    await db.admin.query('UPDATE creatives SET ai_label_applied = true WHERE id = $1', [id]);
    expect(
      (
        await dbError(
          db.admin.query('UPDATE creatives SET ai_label_applied = false WHERE id = $1', [id]),
        )
      ).tag,
    ).toBe('CREATIVE_LABEL_ONLY_UP');
  });

  it('um vídeo que existe tem arquivo, hash, tamanho, custo e instante; hash inválido é recusado; dinheiro é inteiro (INV-010)', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    await walk(id, productId, ['requested', 'generating']);
    const noMedia = await dbError(
      roles
        .executor()
        .query(
          `UPDATE creatives SET status = 'generated', provider_state = 'succeeded' WHERE id = $1`,
          [id],
        ),
    );
    expect(noMedia.sqlstate).toBe('23514');
    const badHash = await dbError(
      roles.executor().query(`UPDATE creatives SET media_sha256 = 'xyz' WHERE id = $1`, [id]),
    );
    expect(badHash.sqlstate).toBe('23514');
    const { rows } = await db.admin.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_name = 'creatives' AND column_name IN ('estimate_usd_micros', 'cost_usd_micros', 'media_bytes')`,
    );
    expect(rows.map((r) => r.data_type)).toEqual(['bigint', 'bigint', 'bigint']);
  });
});

describe('o histórico das decisões do dono (creative_reviews)', () => {
  it('só a API acrescenta; ninguém altera nem apaga; só a rejeição leva motivos; os motivos são os da lista', async () => {
    const { productId, briefId } = await newProduct();
    const id = await plan({ productId, briefId });
    const insert = (as: Actor, decision: string, reasons: string) =>
      roles[as]().query(
        `INSERT INTO creative_reviews (id, creative_id, decision, reasons) VALUES ($1, $2, $3, ${reasons}::text[])`,
        [uuidv7(), id, decision],
      );
    await insert('api', 'approve', `'{}'`);
    await insert('api', 'reject', `ARRAY['wrong_product','claim']`);
    await insert('api', 'appeal', `'{}'`);
    for (const as of ['scheduler', 'executor', 'agents'] as const)
      await expectDenied(insert(as, 'approve', `'{}'`));
    expect((await dbError(insert('api', 'approve', `ARRAY['claim']`))).sqlstate).toBe('23514');
    expect((await dbError(insert('api', 'reject', `ARRAY['cor_errada']`))).sqlstate).toBe('23514');
    expect((await dbError(insert('api', 'maybe', `'{}'`))).sqlstate).toBe('23514');

    await expectDenied(roles.api().query(`UPDATE creative_reviews SET decision = 'approve'`));
    await expectDenied(roles.api().query('DELETE FROM creative_reviews'));
    await expect(db.admin.query(`UPDATE creative_reviews SET note = 'x'`)).rejects.toThrow();
    await expect(db.admin.query('DELETE FROM creative_reviews')).rejects.toThrow();
    for (const as of ['scheduler', 'executor', 'agents'] as const) {
      await roles[as]().query('SELECT count(*) FROM creative_reviews');
    }
  });
});
