import type { ArtifactRef, Intake } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import type { Logger } from '../../lib/logger';
import type { AgentId } from '../definitions';
import type { PageFetcher } from '../web/fetch';

/** Um ator Apify liberado em `knowledge/ops/apify-actors.yaml`. A execução real é do conector (portão do dono). */
export interface ApifyRunner {
  run(input: {
    actor: string;
    query: string;
    maxResults: number;
    signal?: AbortSignal;
  }): Promise<{ items: unknown[]; costUsdMicros: number }>;
}

/** O que cada tarefa carrega para as ferramentas. O produto vem DAQUI, nunca de um argumento do modelo. */
export interface ToolContext {
  /** O papel `agents_rw`: lê o produto e insere evidência; não escreve em mais nada pelas ferramentas. */
  db: Queryable;
  productId: string;
  /**
   * Tarefa sem produto (a análise de um candidato da descoberta, M5a): o `productId` é só um id que não existe no catálogo, então
   * as leituras por produto voltam vazias e a evidência é gravada SEM produto (a FK ficaria violada).
   */
  ephemeral?: boolean;
  taskId: string;
  agent: AgentId;
  /** O que o produto recebeu do dono no envio. */
  intake: Intake;
  /** Os artefatos que o orquestrador entregou: a versão EXATA que o passo deve ler. */
  inputs: readonly ArtifactRef[];
  /** O vídeo sob auditoria (M5): só na tarefa do A5 sobre UM vídeo, que não tem passo de playbook nem artefato de entrada. */
  creativeId?: string | null;
  fetcher: PageFetcher;
  apify: ApifyRunner | null;
  /** Páginas externas que a tarefa pode ler (limite por agente, configuração). */
  maxFetches: number;
  now(): Date;
  /** O fuso da loja (`TZ_STORE`): as datas do calendário e das ofertas são datas da loja. */
  timeZone: string;
  log: Logger;
  signal?: AbortSignal;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
}
