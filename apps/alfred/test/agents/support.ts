/**
 * Apoio dos testes que rodam o Product Engine em modo falso: o orquestrador de verdade, o runtime de agentes de verdade, os
 * roteiros A1 a A5 e o Postgres 17 real. `pipelineFor(rig)` devolve as ferramentas amarradas à bancada.
 */
import { AgentJob } from '@homefy/contracts/agents';
import { assembleAll } from '../../src/agents/prompts';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { AgentRuntime, type RunResult } from '../../src/agents/runtime';
import { DEFAULT_AGENT_SETTINGS } from '../../src/agents/settings';
import { FixturePageFetcher } from '../../src/agents/web/fixture-fetcher';
import type { PageFetcher } from '../../src/agents/web/fetch';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { captureLogger } from '../helpers';
import {
  agentJobs,
  decideCompetitors,
  lastStep,
  runOf,
  startRun,
  type Rig,
} from '../orchestrator/rig';

export { decideCompetitors };
export const NOW = new Date('2026-10-11T18:00:00Z');
export const SUPPLIER = 'https://supplier.example/item';
export const RACK = `${SUPPLIER}/fridge-rack`;

export interface ArtifactRow {
  id: string;
  kind: string;
  version: number;
  status: string;
  content: Record<string, unknown>;
}

export interface SubmitOptions {
  title?: string;
  sourceUrl?: string;
  unitCostCents?: number | null;
  /** M5a: o modo do envio e, na descoberta, os metadados do candidato (o lote os traz). */
  sourceMode?: 'owner_submission' | 'proactive_discovery';
  discovery?: { source: 'winninghunter'; sourceUrls: string[]; retrievedAt: string } | null;
  /** `false`: o produto só existe no Alfred, sem endereço na loja (ADR-059). Padrão: já está na loja. */
  inStore?: boolean;
}

/** A execução está parada no cartão dos concorrentes, esperando o dono? */
async function atCompetitorsGate(rig: Rig, runId: string): Promise<boolean> {
  const last = await lastStep(rig, runId);
  return last.key === 'approve_competitors' && last.status === 'waiting';
}

export function pipelineFor(rig: Rig) {
  const makeRuntime = (
    runner: FakeAgentRunner = new FakeAgentRunner({ clock: () => NOW }),
    fetcher: PageFetcher = new FixturePageFetcher(undefined, () => NOW),
  ): AgentRuntime =>
    new AgentRuntime({
      pool: rig.agents,
      runner,
      fetcher,
      prompts: assembleAll(),
      settings: DEFAULT_AGENT_SETTINGS,
      clock: () => NOW,
      logger: captureLogger(),
      videoProviders: loadVideoProviders(),
    });
  const runtime = makeRuntime();

  /** O job que o orquestrador enfileirou para o passo em andamento. */
  const jobOf = async (runId: string): Promise<AgentJob> => {
    const current = await lastStep(rig, runId);
    const queued = (await agentJobs(rig)).find((j) => j.singleton_key === current.id);
    return AgentJob.parse(queued?.data);
  };

  /** Roda o passo em andamento e deixa o orquestrador andar (o que o evento `agent.task.finished` faria). */
  const step = async (runId: string, using: AgentRuntime = runtime): Promise<RunResult> => {
    const result = await using.run(await jobOf(runId));
    await rig.orchestrator.advance(runId);
    return result;
  };

  /** Roda os passos até a execução parar de esperar um agente (bloqueada, pronta ou esperando a proposta). */
  const drive = async (
    runId: string,
    using: AgentRuntime = runtime,
    max = 12,
    /** `approve` (padrão): o dono marca todos os concorrentes e a execução segue. `stop`: para no cartão, esperando o dono. */
    competitors: 'approve' | 'stop' = 'approve',
  ): Promise<void> => {
    for (let i = 0; i < max; i += 1) {
      if (competitors === 'approve' && (await atCompetitorsGate(rig, runId))) {
        await decideCompetitors(rig, runId);
        continue;
      }
      const run = await runOf(rig, runId);
      if (run.state !== 'running') return;
      const last = await lastStep(rig, runId);
      if (last.status !== 'queued' && last.status !== 'running') return;
      await step(runId, using);
    }
    throw new Error('a execução não parou');
  };

  /** Roda os passos até o próximo passo ser o de `key` (que fica na fila, ainda sem rodar). */
  const driveTo = async (runId: string, key: string): Promise<void> => {
    for (let i = 0; i < 12; i += 1) {
      const last = await lastStep(rig, runId);
      if (last.key === key && (last.status === 'queued' || last.key === 'approve_competitors'))
        return;
      if (await atCompetitorsGate(rig, runId)) {
        await decideCompetitors(rig, runId);
        continue;
      }
      await step(runId);
    }
    throw new Error(`a execução não chegou ao passo ${key}`);
  };

  const submitRack = (notes = '', extra: SubmitOptions = {}) =>
    startRun(rig, {
      title: extra.title ?? 'Fridge Storage Rack',
      ...(extra.inStore === undefined ? {} : { inStore: extra.inStore }),
      intake: {
        sourceUrl: extra.sourceUrl ?? RACK,
        supplier: 'cj',
        notes,
        unitCostCents: extra.unitCostCents === undefined ? 610 : extra.unitCostCents,
        ...(extra.sourceMode ? { sourceMode: extra.sourceMode } : {}),
        ...(extra.discovery !== undefined ? { discovery: extra.discovery } : {}),
      },
    });

  const rows = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> =>
    (await rig.admin.query<T>(sql, params)).rows;

  const artifactsOf = (productId: string): Promise<ArtifactRow[]> =>
    rows<ArtifactRow>(
      'SELECT id, kind, version, status, content FROM artifacts WHERE product_id = $1 ORDER BY kind, version',
      [productId],
    );

  return { makeRuntime, runtime, jobOf, step, drive, driveTo, submitRack, rows, artifactsOf };
}
