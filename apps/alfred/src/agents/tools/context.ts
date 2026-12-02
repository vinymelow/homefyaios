import type { InsightRound } from '../../insights/round';
import type { LearningCase } from '../../learning/case';
import type { RetentionRound } from '../../retention/round';
import type { AdPlanRound, ArtifactRef, Intake } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import type { Logger } from '../../lib/logger';
import type { AgentId } from '../definitions';
import type { WinningHunterReader } from '../../connectors/winninghunter';
import type { PageFetcher } from '../web/fetch';

/**
 * As duas fases do A2 (D-20, ADR-044 §5): `list` lista quem anuncia e NÃO lê nenhuma página de concorrente; `extract` lê só as páginas que o
 * dono marcou no cartão. É imposto aqui, no código: `fetch_page` recusa o que não estiver liberado, qualquer que seja o pedido do modelo.
 */
export type ResearchMode = { mode: 'list' } | { mode: 'extract'; approvedUrls: readonly string[] };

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
  /** O agente da tarefa: do pacote (`A1`…) ou criado pela tela (`U01`…). */
  agent: AgentId | `U${string}`;
  /** O que o produto recebeu do dono no envio. */
  intake: Intake;
  /** Os artefatos que o orquestrador entregou: a versão EXATA que o passo deve ler. */
  inputs: readonly ArtifactRef[];
  /** O vídeo sob auditoria (M5): só na tarefa do A5 sobre UM vídeo, que não tem passo de playbook nem artefato de entrada. */
  creativeId?: string | null;
  /** O envelope do E2 que o orquestrador entregou ao A7 (M6): `agents_rw` não lê `limits`, então ele viaja no job (§5.6). */
  adPlan?: AdPlanRound | null;
  /** A semana que o A8 explica (só a retro semanal); as ferramentas de insight só devolvem o que está aqui. */
  insight?: InsightRound | null;
  /** O fluxo de e-mail que o A9 escreve (só a tarefa de retenção); `get_flow_spec` só devolve o que está aqui. */
  retention?: RetentionRound | null;
  /** O caso do Instrutor (só o A10, M11): `get_learning_case` e `get_agent_files` só devolvem o que está aqui. */
  learning?: LearningToolContext | null;
  fetcher: PageFetcher;
  apify: ApifyRunner | null;
  /** O WinningHunter, só de leitura (`search`/`check_credits`, D-05). `null`/ausente = conta não conectada (P-05). */
  winningHunter?: WinningHunterReader | null;
  /** A fase do A2. Ausente nos demais agentes (o A1 lê a página do fornecedor sem essa trava). */
  research?: ResearchMode;
  /** Páginas externas que a tarefa pode ler (limite por agente, configuração). */
  maxFetches: number;
  /** Imagens do dono que a tarefa pode olhar com `view_owner_attachment` (limite por agente, configuração; ADR-068). Ausente = 0. */
  maxAttachmentViews?: number;
  now(): Date;
  /** O fuso da loja (`TZ_STORE`): as datas do calendário e das ofertas são datas da loja. */
  timeZone: string;
  log: Logger;
  signal?: AbortSignal;
  /** Raiz de `knowledge/` (os testes apontam para um sandbox). */
  root?: string;
  /**
   * Arquivos de conhecimento com a camada de revisões aplicada (M11; ADR-049 §4), por caminho a partir da raiz (`knowledge/categories/kitchen.md`):
   * a ferramenta que lê um deles do disco usa este texto. Ausente = nenhum arquivo revisado fora do prompt.
   */
  overlayFiles?: ReadonlyMap<string, string>;
}

/** Um arquivo que o agente-alvo carrega, com o texto de HOJE (a base com a camada já aplicada): o `before` de uma revisão sai daqui. */
export interface AgentFileText {
  path: string;
  kind: 'agent' | 'skill' | 'knowledge';
  text: string;
}

/** O que o runtime prepara para as ferramentas do Instrutor: o caso lido do banco e os arquivos do agente-alvo. */
export interface LearningToolContext {
  case: LearningCase;
  /** A categoria do produto resolvida para o arquivo de `knowledge/categories/` (o escopo `category` usa este nome). */
  category: string | null;
  files: readonly AgentFileText[];
  /**
   * Só ao criar um agente (T-1109): o que o agente novo vai receber por código (as ferramentas de leitura, os contratos genéricos) e os nomes de
   * arquivo que já têm dono. O Instrutor escreve o texto; isto ele não escolhe.
   */
  newAgent?: {
    tools: readonly { name: string; label: string }[];
    contracts: readonly string[];
    takenSlugs: readonly string[];
  } | null;
}
