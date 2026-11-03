import {
  ACTOR_PATTERN,
  EVENT_TYPES,
  EVENTS,
  parseEnvelope,
  type EventType,
} from '@homefy/contracts';
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendEvent } from '../src/ledger';
import { ROLE_NAMES, type RoleName } from '../src/roles/matrix';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

/** Primeiro papel de aplicação que o banco autoriza a emitir como `actor`. */
async function roleFor(actor: string): Promise<RoleName | undefined> {
  for (const role of ROLE_NAMES) {
    const { rows } = await db.admin.query<{ ok: boolean }>(
      'SELECT actor_allowed_for_role($1, $2) AS ok',
      [role, actor],
    );
    if (rows[0]?.ok) return role;
  }
  return undefined;
}

// INV-005: o catálogo do código (@homefy/contracts), a tabela do documento (§6.3) e o banco não divergem.
describe('INV-005 — catálogo de eventos: código × banco', () => {
  it('event_types no banco é exatamente o catálogo do código', async () => {
    const { rows } = await db.admin.query<{ type: string }>(
      'SELECT type FROM event_types ORDER BY type COLLATE "C"',
    );
    expect(rows.map((r) => r.type)).toEqual([...EVENT_TYPES].sort());
  });

  it('o padrão de ator do contrato é o mesmo dos CHECKs do banco', async () => {
    const { rows } = await db.admin.query<{ def: string }>(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
        WHERE c.contype = 'c' AND c.conrelid IN ('events'::regclass, 'killswitch'::regclass)
          AND pg_get_constraintdef(c.oid) ~ '(actor|changed_by)'`,
    );
    expect(rows).toHaveLength(2);
    for (const { def } of rows) expect(def).toContain(ACTOR_PATTERN);
  });

  it.each(EVENT_TYPES)(
    '%s: algum papel do banco pode emitir como um dos atores declarados',
    async (type) => {
      const roles = await Promise.all(EVENTS[type].actors.map(roleFor));
      expect(
        roles.some((r) => r !== undefined),
        `atores de ${type}: ${EVENTS[type].actors.join(', ')}`,
      ).toBe(true);
    },
  );

  it.each(EVENT_TYPES)(
    '%s: grava no Ledger e volta intacto pelo envelope (ida e volta completa)',
    async (type) => {
      const def = EVENTS[type];
      const actor = def.actors[0] as string;
      const role = (await roleFor(actor)) as RoleName;
      const subject = { type: def.subjects[0] as string, id: `subject-${type}` };
      const id = uuidv7();

      const { seq } = await appendEvent(db.pool(role), {
        id,
        type,
        subjectType: subject.type,
        subjectId: subject.id,
        actor,
        correlationId: uuidv7(),
        causationId: null,
        idempotencyKey: `catalog-test:${type}`,
        payload: EVENT_EXAMPLES[type],
      });

      const { rows } = await db.admin.query(`SELECT * FROM events WHERE seq = $1`, [seq]);
      const row = rows[0];
      const envelope = parseEnvelope({
        id: row.id,
        seq: row.seq,
        ts: (row.ts as Date).toISOString(),
        type: row.type,
        schemaVersion: row.schema_version,
        subject: { type: row.subject_type, id: row.subject_id },
        actor: row.actor,
        correlationId: row.correlation_id,
        causationId: row.causation_id,
        idempotencyKey: row.idempotency_key,
        payload: row.payload,
      });
      expect(envelope.type).toBe(type as EventType);
      expect(envelope.payload).toEqual(def.payload.parse(EVENT_EXAMPLES[type]));
    },
  );
});
