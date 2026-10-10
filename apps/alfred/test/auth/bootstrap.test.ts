/** Código de bootstrap: formato, entropia, normalização, validade e uso único (IMPLEMENTATION.md §11.4). */
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BOOTSTRAP_TTL_MINUTES,
  claimBootstrapCode,
  findUsableBootstrapCode,
  generateBootstrapCode,
  issueBootstrapCode,
  normalizeBootstrapCode,
} from '../../src/auth/bootstrap';

const SECRET = 's'.repeat(48);

describe('formato', () => {
  it('20 caracteres em 4 grupos de 5, só do alfabeto sem ambiguidades', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateBootstrapCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/);
    }
  });

  it('não se repete (100 bits de entropia)', () => {
    const seen = new Set(Array.from({ length: 5000 }, generateBootstrapCode));
    expect(seen.size).toBe(5000);
  });

  it('todos os 32 símbolos aparecem: sem viés grosseiro na escolha dos caracteres', () => {
    const symbols = new Set(
      Array.from({ length: 400 }, generateBootstrapCode).join('').replace(/-/g, ''),
    );
    expect(symbols.size).toBe(32);
  });

  it('a normalização aceita o que a pessoa digita', () => {
    expect(normalizeBootstrapCode(' abcde-fghjk mnpqr-stvwx ')).toBe('ABCDEFGHJKMNPQRSTVWX');
    expect(normalizeBootstrapCode('o0il1')).toBe('00111');
  });
});

describe('ciclo de vida no banco', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });
  const api = () => db.pool('api_rw');

  it('só o HMAC fica no banco, e o prazo é de 15 minutos', async () => {
    const issued = await issueBootstrapCode(api(), SECRET);

    expect(Math.round((issued.expiresAt.getTime() - Date.now()) / 60_000)).toBe(
      BOOTSTRAP_TTL_MINUTES,
    );
    const row = (
      await db.admin.query<{ code_hash: Buffer }>('SELECT code_hash FROM bootstrap_codes')
    ).rows[0];
    expect(row?.code_hash).toHaveLength(32);
    expect(row?.code_hash.includes(Buffer.from(normalizeBootstrapCode(issued.code)))).toBe(false);
  });

  it('um segredo de servidor diferente não reconhece o código', async () => {
    const { code } = await issueBootstrapCode(api(), SECRET);
    expect(await findUsableBootstrapCode(api(), SECRET, code)).not.toBeNull();
    expect(await findUsableBootstrapCode(api(), 'z'.repeat(48), code)).toBeNull();
  });

  it('emitir um novo apaga os não usados anteriores', async () => {
    const first = await issueBootstrapCode(api(), SECRET);
    const second = await issueBootstrapCode(api(), SECRET);
    expect(await findUsableBootstrapCode(api(), SECRET, first.code)).toBeNull();
    expect(await findUsableBootstrapCode(api(), SECRET, second.code)).not.toBeNull();
    expect(
      (await db.admin.query('SELECT 1 FROM bootstrap_codes WHERE used_at IS NULL')).rowCount,
    ).toBe(1);
  });

  it('emitir um novo código com um registro em andamento (desafio pendente) não falha e leva o desafio junto', async () => {
    const first = await issueBootstrapCode(api(), SECRET);
    const found = await findUsableBootstrapCode(api(), SECRET, first.code);
    await api().query(
      `INSERT INTO webauthn_challenges (id, purpose, challenge, bootstrap_code_id, expires_at)
       VALUES (gen_random_uuid(), 'register', 'desafio', $1, now() + interval '5 minutes')`,
      [found?.id],
    );

    const second = await issueBootstrapCode(api(), SECRET); // antes: violação de chave estrangeira

    expect(await findUsableBootstrapCode(api(), SECRET, first.code)).toBeNull();
    expect(await findUsableBootstrapCode(api(), SECRET, second.code)).not.toBeNull();
    expect((await db.admin.query('SELECT 1 FROM webauthn_challenges')).rowCount).toBe(0);
  });

  it('20 tentativas simultâneas de consumir o mesmo código: exatamente uma vence', async () => {
    const { code } = await issueBootstrapCode(api(), SECRET);
    const found = await findUsableBootstrapCode(api(), SECRET, code);
    const id = found?.id as string;

    const results = await Promise.all(
      Array.from({ length: 20 }, () => claimBootstrapCode(api(), id)),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await findUsableBootstrapCode(api(), SECRET, code)).toBeNull();
  });

  it('código vencido não é consumido nem reconhecido', async () => {
    const { code } = await issueBootstrapCode(api(), SECRET);
    const id = (await findUsableBootstrapCode(api(), SECRET, code))?.id as string;
    await db.admin.query(
      `UPDATE bootstrap_codes SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'`,
    );
    expect(await findUsableBootstrapCode(api(), SECRET, code)).toBeNull();
    expect(await claimBootstrapCode(api(), id)).toBe(false);
  });
});
