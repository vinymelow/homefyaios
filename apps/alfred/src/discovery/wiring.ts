/**
 * A montagem do lote de descoberta no processo dos agentes (M5a; M14; ADR-044 §4; ADR-057 §8). Fica fora de `main.agents.ts` para ter teste:
 * o MESMO leitor do Winning Hunter (só de leitura, D-05) vai para o lote e para o runtime dos agentes. Sem ele no runtime, `wh_search` e
 * `wh_check_credits` respondem "não conectado" ao A2 e ao A11 mesmo com a conta ligada (o defeito achado na auditoria de 10/11/2026).
 */
import type { Pool } from '@homefy/db';
import type { AgentRuntime } from '../agents/runtime';
import type { PageFetcher } from '../agents/web/fetch';
import type { WinningHunterReader } from '../connectors/winninghunter';
import type { DiscoveryBatchDeps } from './batch';
import type { DiscoveryConfig } from './config';
import { loadResearchConfig, type ResearchConfig } from './research-config';

export interface DiscoveryWiring {
  pool: Pool;
  /** O leitor que TAMBÉM foi entregue ao runtime (`AgentRuntimeOptions.winningHunter`). `null` = conta não conectada (P-05). */
  reader: WinningHunterReader | null;
  fetcher: PageFetcher;
  runtime: Pick<AgentRuntime, 'analyzeDiscoveryCandidate' | 'runResearch'>;
  config: DiscoveryConfig;
  timeZone: string;
  /** Só os testes trocam: o padrão lê `knowledge/ops/research.yaml` a cada lote. */
  researchConfig?: () => ResearchConfig;
}

export function discoveryDepsOf(wiring: DiscoveryWiring): DiscoveryBatchDeps {
  const { runtime } = wiring;
  return {
    pool: wiring.pool,
    reader: wiring.reader,
    fetcher: wiring.fetcher,
    analyzer: { analyze: (input) => runtime.analyzeDiscoveryCandidate(input) },
    // M14 (ADR-057): o Research tria o lote uma vez, antes do A1. O arquivo de números é relido a cada lote (o dono o edita).
    researcher: { research: (request) => runtime.runResearch(request) },
    researchConfig: wiring.researchConfig ?? (() => loadResearchConfig()),
    config: wiring.config,
    timeZone: wiring.timeZone,
  };
}
