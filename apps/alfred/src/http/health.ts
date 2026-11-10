/**
 * `/healthz` (o processo está vivo) e `/readyz` (pode receber tráfego). Só a rede interna alcança as duas: o Caddy
 * público expõe apenas webhooks e ferramentas de voz (IMPLEMENTATION.md §4.4, §17.4).
 *
 * `/readyz` confere o que um deploy ruim estraga primeiro:
 *  - o banco responde;
 *  - a conexão é do papel certo (`api_rw`): uma `DATABASE_URL` apontando para outro papel quebraria o privilégio mínimo;
 *  - o esquema bate com a matriz de privilégios (INV-021). Migração faltando, ou à frente do código, aparece aqui,
 *    porque a matriz cita tabelas e funções que passam a não existir (ou passam a existir sem decisão);
 *  - o kill switch é legível.
 * A conferência da matriz é cara (algumas dezenas de consultas); fica em cache por alguns segundos.
 *
 * `/readyz` também diz o estado de cada integração de cada processo (ADR-053: `conectado` ou `não conectado`, e o que falta). Integração
 * desligada NÃO tira a API do ar: é o boot degradado (INV-011), não uma falha.
 */
import { getKillswitch, schemaAhead, verifyGrants, type Pool, type RoleName } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { processIntegrations } from '../system/status';

export interface HealthDeps {
  pool: Pool;
  /** Papel de banco que este processo deve usar. */
  expectedRole: RoleName;
  /** Por quanto tempo reaproveitar a conferência da matriz. Padrão: 30 s. */
  grantsCacheMs?: number;
  /** Teto de cada verificação. Padrão: 3 s. */
  checkTimeoutMs?: number;
}

interface Check {
  ok: boolean;
  /** Texto curto para quem opera; nunca contém segredo. */
  detail?: string;
  [extra: string]: unknown;
}

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`sem resposta em ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });

export function registerHealthRoutes(app: FastifyInstance, deps: HealthDeps): void {
  const cacheMs = deps.grantsCacheMs ?? 30_000;
  const timeoutMs = deps.checkTimeoutMs ?? 3_000;
  const startedAt = Date.now();
  let grantsCache: { at: number; problems: string[] } | null = null;

  app.get('/healthz', () => ({
    status: 'ok',
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
  }));

  app.get('/readyz', async (_request, reply) => {
    const checks: Record<string, Check> = {};

    try {
      const { rows } = await withTimeout(
        deps.pool.query<{ role: string }>('SELECT session_user::text AS role'),
        timeoutMs,
      );
      checks.database = { ok: true };
      const role = rows[0]?.role;
      checks.role =
        role === deps.expectedRole
          ? { ok: true, role }
          : {
              ok: false,
              detail: `conectado como "${role ?? '?'}", esperado "${deps.expectedRole}"`,
            };
    } catch (error) {
      checks.database = {
        ok: false,
        detail: error instanceof Error ? error.message : 'falha desconhecida',
      };
    }

    if (checks.database.ok) {
      try {
        if (!grantsCache || Date.now() - grantsCache.at > cacheMs) {
          grantsCache = {
            at: Date.now(),
            problems: await withTimeout(
              // Na volta de uma atualização o banco está à frente desta versão: os objetos novos não são divergência (G-201).
              verifyGrants(deps.pool, { schemaAhead: await schemaAhead(deps.pool) }),
              timeoutMs * 3,
            ),
          };
        }
        const problems = grantsCache.problems;
        checks.schema =
          problems.length === 0
            ? { ok: true }
            : {
                ok: false,
                detail: `${problems.length} divergência(s) da matriz de privilégios`,
                problems: problems.slice(0, 5),
              };
      } catch (error) {
        checks.schema = {
          ok: false,
          detail: error instanceof Error ? error.message : 'falha desconhecida',
        };
      }

      try {
        const state = await withTimeout(getKillswitch(deps.pool), timeoutMs);
        checks.killswitch = { ok: true, level: state.level };
      } catch (error) {
        checks.killswitch = {
          ok: false,
          detail: error instanceof Error ? error.message : 'falha desconhecida',
        };
      }
    }

    const ready = Object.values(checks).every((c) => c.ok);
    let integrations: Record<string, Record<string, string>> | null = null;
    if (checks.database.ok) {
      try {
        const processes = await withTimeout(processIntegrations(deps.pool), timeoutMs);
        integrations = Object.fromEntries(
          processes.map((p) => [
            p.process,
            Object.fromEntries(
              p.integrations.map((i) => [
                i.integration,
                i.state === 'on'
                  ? i.simulated
                    ? 'conectado (falso)'
                    : 'conectado'
                  : i.missing.length > 0
                    ? `não conectado (falta ${i.missing.join(', ')})`
                    : 'não conectado',
              ]),
            ),
          ]),
        );
      } catch {
        integrations = null; // a tabela é só informação: a prontidão não depende dela
      }
    }
    return reply
      .code(ready ? 200 : 503)
      .send({ status: ready ? 'ready' : 'not_ready', checks, integrations });
  });
}
