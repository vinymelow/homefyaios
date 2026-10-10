import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR } from '../src/migrate';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { count } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

// INV-011 — o padrão seguro é parar. Nenhum teto financeiro é semeado com valor inventado
// (RECONCILIATION.md P-08): sem teto definido pelo dono, a política nega ação que gasta.
describe('INV-011 — nenhum teto financeiro nem nível de autonomia nasce com valor inventado', () => {
  it('limits e autonomy_levels saem vazios das migrações', async () => {
    expect(await count(db.admin, 'limits')).toBe(0);
    expect(await count(db.admin, 'autonomy_levels')).toBe(0);
  });

  it('nenhuma migração semeia limits ou autonomy_levels', () => {
    const sql = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.up.sql'))
      .map((f) => readFileSync(join(MIGRATIONS_DIR, f), 'utf8'))
      .join('\n')
      .replace(/--.*$/gm, ''); // comentários não contam
    expect(sql).not.toMatch(/INSERT\s+INTO\s+(public\.)?limits\b/i);
    expect(sql).not.toMatch(/INSERT\s+INTO\s+(public\.)?autonomy_levels\b/i);
  });

  it('o estado inicial do sistema é registrado e normal (nível 0), sem poder de gastar', async () => {
    const { rows } = await db.admin.query(`SELECT level, changed_by, reason FROM killswitch`);
    expect(rows).toEqual([{ level: 0, changed_by: 'system', reason: 'estado inicial' }]);
  });
});
