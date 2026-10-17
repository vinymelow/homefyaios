/**
 * O que a amostragem lê do passado da categoria (`creatives/review-history.ts`; M5, T-509; RECONCILIATION G-109), com Postgres 17 de
 * verdade: quantos vídeos já passaram nas checagens e no Auditor, como o dono julgou os últimos, e a trava que impede dois vídeos
 * auditados ao mesmo tempo de contarem o mesmo "vigésimo". INV-012: banco real, nunca um simulacro.
 */
import { uuidv7 } from '@homefy/core';
import { withTransaction } from '@homefy/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categoryOf, lockCategory, readReviewHistory } from '../../src/creatives/review-history';
import { createVideoRig, type VideoRig } from './seed';

let rig: VideoRig;
beforeAll(async () => {
  rig = await createVideoRig();
});
afterAll(async () => {
  await rig.close();
});

/** Um produto da categoria dada (ou sem categoria) com um vídeo; devolve o id do vídeo. */
async function creativeIn(category: string | null): Promise<string> {
  const productId = await rig.newProduct();
  await rig.db.admin.query('UPDATE products SET category = $2 WHERE id = $1', [
    productId,
    category,
  ]);
  return (await rig.seed({ productId })).creativeId;
}

const passAudit = (id: string) =>
  rig.db.admin.query(
    `UPDATE creatives SET audit_verdict = 'PASS', audit_issues = '[]'::jsonb, audited_at = now() WHERE id = $1`,
    [id],
  );

async function review(creativeId: string, decision: 'approve' | 'reject' | 'appeal', at: Date) {
  await rig.db.admin.query(
    `INSERT INTO creative_reviews (id, creative_id, decision, decided_at) VALUES ($1, $2, $3, $4)`,
    [uuidv7(), creativeId, decision, at],
  );
}

describe('a categoria do produto', () => {
  it('é a do A1; sem categoria (ou só espaços) vale `uncategorized`', async () => {
    const withCategory = await rig.newProduct();
    await rig.db.admin.query(`UPDATE products SET category = '  Cozinha ' WHERE id = $1`, [
      withCategory,
    ]);
    expect(await categoryOf(rig.scheduler(), withCategory)).toBe('Cozinha');

    const blank = await rig.newProduct();
    await rig.db.admin.query(`UPDATE products SET category = '   ' WHERE id = $1`, [blank]);
    expect(await categoryOf(rig.scheduler(), blank)).toBe('uncategorized');

    expect(await categoryOf(rig.scheduler(), await rig.newProduct())).toBe('uncategorized');
  });
});

describe('quantos vídeos já passaram nas checagens e no Auditor', () => {
  it('conta só os PASS da MESMA categoria, de qualquer produto, sem o próprio vídeo', async () => {
    const a = await creativeIn('housewares');
    const b = await creativeIn('housewares');
    const c = await creativeIn('housewares');
    const other = await creativeIn('pets');
    const noVerdict = await creativeIn('housewares');
    for (const id of [a, b, other]) await passAudit(id);
    // `c` não tem veredicto e `noVerdict` também: não contam.
    void c;
    void noVerdict;

    const history = await readReviewHistory(rig.scheduler(), {
      creativeId: c,
      category: 'housewares',
      window: 10,
    });
    expect(history.passedBefore).toBe(2); // a e b; `other` é de pets

    // Quando é o próprio `a` que está sendo decidido, ele não se conta.
    const own = await readReviewHistory(rig.scheduler(), {
      creativeId: a,
      category: 'housewares',
      window: 10,
    });
    expect(own.passedBefore).toBe(1);
  });

  it('REWORK e BLOCK do Auditor não contam como "passou"', async () => {
    const rework = await creativeIn('toys');
    await rig.db.admin.query(
      `UPDATE creatives SET audit_verdict = 'REWORK', audit_issues = '[{}]'::jsonb, audited_at = now() WHERE id = $1`,
      [rework],
    );
    const asking = await creativeIn('toys');
    const history = await readReviewHistory(rig.scheduler(), {
      creativeId: asking,
      category: 'toys',
      window: 10,
    });
    expect(history.passedBefore).toBe(0);
  });

  it('a categoria "uncategorized" junta quem não tem categoria', async () => {
    const a = await creativeIn(null);
    const b = await creativeIn('');
    await passAudit(a);
    const history = await readReviewHistory(rig.scheduler(), {
      creativeId: b,
      category: 'uncategorized',
      window: 10,
    });
    expect(history.passedBefore).toBeGreaterThanOrEqual(1);
  });
});

describe('como o dono julgou os últimos vídeos da categoria', () => {
  it('as mais novas primeiro, limitadas à janela, só aprovação e rejeição (o recurso não é julgamento) e só da categoria', async () => {
    const mine = await creativeIn('garden');
    const other = await creativeIn('beauty');
    const t0 = Date.parse('2026-10-01T10:00:00Z');
    const at = (minutes: number) => new Date(t0 + minutes * 60_000);
    await review(mine, 'approve', at(1));
    await review(mine, 'reject', at(2));
    await review(mine, 'appeal', at(3)); // não conta
    await review(other, 'reject', at(4)); // outra categoria: não conta
    await review(mine, 'approve', at(5));
    await review(mine, 'reject', at(6));

    const all = await readReviewHistory(rig.scheduler(), {
      creativeId: mine,
      category: 'garden',
      window: 10,
    });
    // do mais novo ao mais antigo: reject(6), approve(5), reject(2), approve(1)
    expect(all.recentRejections).toEqual([true, false, true, false]);

    const two = await readReviewHistory(rig.scheduler(), {
      creativeId: mine,
      category: 'garden',
      window: 2,
    });
    expect(two.recentRejections).toEqual([true, false]);
  });

  it('categoria sem nenhuma revisão: lista vazia (sem dado, sem escala)', async () => {
    const lonely = await creativeIn('stationery');
    const history = await readReviewHistory(rig.scheduler(), {
      creativeId: lonely,
      category: 'stationery',
      window: 10,
    });
    expect(history).toEqual({ passedBefore: 0, recentRejections: [] });
  });
});

describe('a trava da categoria', () => {
  it('duas decisões da mesma categoria andam uma depois da outra; categorias diferentes não se esperam', async () => {
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = withTransaction(rig.scheduler(), async (tx) => {
      await lockCategory(tx, 'locked');
      order.push('primeira pegou');
      await held;
      order.push('primeira soltou');
    });
    // Dá tempo da primeira pegar a trava antes de a segunda tentar.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const second = withTransaction(rig.scheduler(), async (tx) => {
      await lockCategory(tx, 'locked');
      order.push('segunda pegou');
    });
    const elsewhere = withTransaction(rig.scheduler(), async (tx) => {
      await lockCategory(tx, 'outra');
      order.push('outra categoria pegou');
    });
    await elsewhere; // não espera pela primeira
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(order).toEqual(['primeira pegou', 'outra categoria pegou']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual([
      'primeira pegou',
      'outra categoria pegou',
      'primeira soltou',
      'segunda pegou',
    ]);
  });
});
