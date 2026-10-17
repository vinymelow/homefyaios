/**
 * `GET /api/limits` e `PUT /api/limits/:key` (IMPLEMENTATION.md §11.2; ADR-040 ponto 1; ADR-041 ponto 13; RECONCILIATION G-94, G-115;
 * INV-009, INV-011). O dono vê e define os tetos.
 *
 * `GET` lista a lista fechada de chaves com o valor que o dono pôs (`null` = nunca definido: para o que gasta, nada acontece) e, onde
 * o pacote de planejamento sugeria um número (`knowledge/ops/limits.yaml`), a REFERÊNCIA, para a tela mostrá-la como dica a confirmar,
 * nunca como valor preenchido. Só leitura.
 *
 * `PUT` define um teto. A tabela `limits` sai vazia das migrações: nenhum teto nasce com valor inventado, e sem teto a ação que gasta
 * não acontece. É esta rota que o dono usa para defini-lo (o teto diário de minutos de voz e os três tetos de IA e vídeo). Regras:
 *  - exige a passkey recente (mexer num teto é decisão sobre dinheiro; o cartão de confirmação forte vale aqui como no kill switch);
 *  - só aceita as chaves da lista fechada de `@homefy/contracts` (`LIMIT_DEFINITIONS`): um limite que ninguém lê dá falsa segurança;
 *  - valida o valor (inteiro, dentro da faixa da chave) antes de tocar no banco;
 *  - grava o valor e o `limit.changed` (com o valor de antes e o de depois) na MESMA transação. Repetir o valor atual não grava nada.
 */
import {
  isLimitKey,
  LIMIT_DEFINITIONS,
  LIMIT_KEYS,
  LimitsResponse,
  LimitSetRequest,
  LimitSetResponse,
} from '@homefy/contracts';
import { ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { emit } from '../../ledger/emit';
import type { LimitReferences } from '../../lib/limit-references';
import { readLimit } from '../../lib/limits';
import type { AuthHooks } from '../auth-hooks';
import { runIdempotent } from '../idempotency';

export interface LimitRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
  /** Os números de referência do pacote (`knowledge/ops/limits.yaml`), só para a tela. Sem eles, nenhum teto mostra referência. */
  references?: LimitReferences;
}

export function registerLimitRoutes(api: FastifyInstance, deps: LimitRouteDeps): void {
  const { pool, hooks } = deps;
  const references = deps.references ?? {};

  api.get('/limits', async () => {
    const { rows } = await pool.query<{ key: string; value: string; updated_at: Date }>(
      'SELECT key, value::text AS value, updated_at FROM limits WHERE key = ANY($1::text[])',
      [LIMIT_KEYS],
    );
    const stored = new Map(rows.map((row) => [row.key, row]));
    return LimitsResponse.parse({
      items: LIMIT_KEYS.map((key) => {
        const definition = LIMIT_DEFINITIONS[key];
        const row = stored.get(key);
        return {
          key,
          label: definition.label,
          unit: definition.unit,
          min: definition.min,
          max: definition.max,
          integer: definition.integer,
          value: row === undefined ? null : Number(row.value),
          updatedAt: row === undefined ? null : row.updated_at.toISOString(),
          reference: references[key] ?? null,
        };
      }),
    });
  });

  api.put('/limits/:key', async (request, reply) => {
    // A passkey recente vem primeiro: quem não a tem não descobre quais chaves existem nem que faixa cada uma aceita.
    await hooks.requireStrong(request);

    const { key } = request.params as { key: string };
    if (!isLimitKey(key)) {
      throw new ValidationError(
        'limit.unknown_key',
        'Este teto não existe. Os tetos que o Alfred já usa estão no Jarvis.',
      );
    }
    const body = LimitSetRequest.parse(request.body);
    const definition = LIMIT_DEFINITIONS[key];
    const { value } = body;
    if (
      !Number.isFinite(value) ||
      (definition.integer && !Number.isInteger(value)) ||
      value < definition.min ||
      value > definition.max
    ) {
      throw new ValidationError(
        'limit.out_of_range',
        `${definition.label}: informe ${definition.integer ? 'um número inteiro' : 'um número'} de ${definition.min} a ${definition.max} (${definition.unit}).`,
      );
    }

    return runIdempotent(pool, request, reply, `PUT /api/limits/${key}`, body, async (tx) => {
      // Duas definições simultâneas do mesmo teto se enfileiram: cada uma registra o "de antes" que de fato viu.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`limit:${key}`]);
      const previous = await readLimit(tx, key);
      if (previous === value) {
        const { rows } = await tx.query<{ updated_at: Date }>(
          'SELECT updated_at FROM limits WHERE key = $1',
          [key],
        );
        return {
          status: 200,
          body: LimitSetResponse.parse({
            key,
            value,
            previous,
            changed: false,
            updatedAt: (rows[0] as { updated_at: Date }).updated_at.toISOString(),
          }),
        };
      }
      const { rows } = await tx.query<{ updated_at: Date }>(
        `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = 'operator', updated_at = now()
         RETURNING updated_at`,
        [key, value],
      );
      await emit(tx, {
        type: 'limit.changed',
        subject: { type: 'limit', id: key },
        actor: 'operator',
        payload: { limitKey: key, from: previous, to: value, reason: body.reason ?? null },
      });
      request.log.warn({ key, from: previous, to: value }, 'teto alterado pelo dono');
      return {
        status: 200,
        body: LimitSetResponse.parse({
          key,
          value,
          previous,
          changed: true,
          updatedAt: (rows[0] as { updated_at: Date }).updated_at.toISOString(),
        }),
      };
    });
  });
}
