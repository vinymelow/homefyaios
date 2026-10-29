/**
 * O System Control na API (M12; ADR-054 ponto 2; T-1202; IMPLEMENTATION.md §11.2 e §13.7):
 *
 *   GET /api/departments        os sete departamentos, cada um com os números (já formatados, "sem dados" = null) e os cartões abertos
 *   GET /api/departments/:id    um departamento (a voz o lê em `show_department` e `department_metrics`)
 *
 * Só leitura. Barato: uma consulta por departamento e uma leitura da fila de cartões, com um cache que vale enquanto o Ledger não anda (a
 * cabeça do Ledger é a chave: tudo o que muda um número ou um cartão deixa evento, INV-009) e por no máximo `cacheMs`. A tela e a voz pedem
 * juntas sem repetir as somas, e o cache nunca esconde uma decisão.
 */
import { DepartmentId, DepartmentsResponse, DepartmentView } from '@homefy/contracts';
import { NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readDepartments } from '../../departments/view';
import type { PolicyEngine } from '../../policy/engine';

export interface DepartmentRouteDeps {
  pool: Pool;
  engine: PolicyEngine;
  clock?: () => Date;
  /** Por quanto tempo, no máximo, a resposta vale sem reler o banco (padrão 30 s; `0` desliga). Um evento novo no Ledger a invalida antes. */
  cacheMs?: number;
  /** A meta de "certo de primeira" (`quality.target_adjust_rounds`; ADR-055 §3), para a média de "Ajustar" por departamento. */
  targetAdjustRounds?: number;
}

const Params = z.object({ id: z.string().min(1).max(40) });

export function registerDepartmentRoutes(api: FastifyInstance, deps: DepartmentRouteDeps): void {
  const clock = deps.clock ?? (() => new Date());
  const cacheMs = deps.cacheMs ?? 30_000;
  let cached: { at: number; head: number; value: DepartmentsResponse } | null = null;

  const ledgerHead = async (): Promise<number> => {
    const { rows } = await deps.pool.query<{ head: string }>(
      'SELECT coalesce(max(seq), 0)::text AS head FROM events',
    );
    return Number(rows[0]?.head ?? 0);
  };

  const read = async (): Promise<DepartmentsResponse> => {
    const now = clock();
    const head = await ledgerHead();
    if (cached && cacheMs > 0 && cached.head === head && now.getTime() - cached.at < cacheMs) {
      return cached.value;
    }
    const value = DepartmentsResponse.parse({
      generatedAt: now.toISOString(),
      departments: await readDepartments(deps.pool, deps.engine, now, deps.targetAdjustRounds ?? 0),
    });
    cached = { at: now.getTime(), head, value };
    return value;
  };

  api.get('/departments', async () => read());

  api.get('/departments/:id', async (request) => {
    const { id } = Params.parse(request.params);
    const parsed = DepartmentId.safeParse(id);
    if (!parsed.success) {
      throw new NotFoundError('department.not_found', `Não existe o departamento "${id}".`);
    }
    const all = await read();
    const view = all.departments.find((d) => d.id === parsed.data);
    if (!view)
      throw new NotFoundError('department.not_found', `Não existe o departamento "${id}".`);
    return DepartmentView.parse(view);
  });
}
