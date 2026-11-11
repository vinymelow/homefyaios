/**
 * A ficha de cada agente do pacote em português, para a tela Agentes (M11; ADR-049 §6; ROADMAP T-1108): o nome, o que faz em uma frase e quem o
 * aciona. O texto que o MODELO lê continua o arquivo de `.claude/agents/` (inglês, com hash no `prompts.lock.json`); isto é só a legenda para o
 * dono, curta (pedido do dono, 20/10/2026), e não entra em prompt nenhum.
 *
 * O que o agente PODE fazer (ferramentas) não está aqui: vem do registro de ferramentas (`tools/catalog.ts`).
 */
import type { AgentId } from './definitions';

export interface AgentProfile {
  name: string;
  summary: string;
  /** Quem aciona, em português curto. */
  triggers: readonly string[];
  /** O contrato da saída (o nome do esquema em `@homefy/contracts/agents`), ou `null` (o A0 não roda tarefa na app). */
  output: string | null;
}

export const AGENT_PROFILES: Readonly<Record<AgentId, AgentProfile>> = {
  A0: {
    name: 'Alfred',
    // Na app o A0 não roda tarefa nenhuma (G-83, G-207): briefing, comandos e cartões são código, e a voz tem prompt próprio. A ficha diz isso ao
    // dono, em vez de prometer um modelo lendo as mensagens dele. Os horários dos briefings são configuração (`channels.yaml`), não texto daqui.
    summary:
      'Seu ponto de contato: briefings, STATUS, comandos e cartões. Na app esses textos são feitos por código, sem modelo; esta ficha vale no modo manual.',
    triggers: [
      'Na app: nenhum (briefings, comandos e cartões são código)',
      'No modo manual: você, no Claude Code',
    ],
    output: null,
  },
  A1: {
    name: 'Analista de Produto',
    summary:
      'Transforma o link do fornecedor em fatos verificados, custo, riscos e uma nota de 0 a 100 com a decisão (testar, kit, perguntar, rejeitar).',
    triggers: ['Você envia um produto (PLB-SALES-001, passo 1)', 'O lote semanal da Descoberta'],
    output: 'IntelBrief',
  },
  A2: {
    name: 'Pesquisador de Mercado',
    summary:
      'Mostra como o produto já é vendido nos EUA: concorrentes, anúncios antigos, linguagem e objeções dos clientes. Extrai padrões, nunca copia.',
    triggers: [
      'Depois do Analista de Produto (PLB-SALES-001)',
      'Os concorrentes que você marca no cartão',
    ],
    output: 'EvidencePack',
  },
  A3: {
    name: 'Estrategista e Redator',
    summary:
      'Escolhe consciência, ângulo e oferta e escreve a copy da página e dos anúncios. Toda frase presa a um fato do produto.',
    triggers: ['Depois da pesquisa (PLB-SALES-001)', 'Seu pedido de reescrever a página'],
    output: 'CopyDoc',
  },
  A4: {
    name: 'Construtor de Página',
    summary:
      'Monta o HTML da página do produto com os componentes aprovados, celular primeiro. Nunca mexe no tema, nunca acrescenta promessa.',
    triggers: ['Depois da copy aprovada (PLB-SALES-001)'],
    output: 'HtmlFragment',
  },
  A5: {
    name: 'Auditor',
    summary:
      'Último portão antes do cliente: revisa página, roteiro e vídeo e devolve PASS, REWORK ou BLOCK com a regra e a correção.',
    triggers: [
      'Cada página antes do cartão (PLB-SALES-001)',
      'Cada roteiro e cada vídeo (PLB-CREATIVE-001)',
    ],
    output: 'AuditVerdict',
  },
  A6: {
    name: 'Diretor de Criação',
    summary:
      'Planeja a rodada de criativos: conceitos distintos, roteiros UGC com 3 ganchos, modo de produção e divulgação de IA.',
    triggers: ['Seu pedido de criativos (PLB-CREATIVE-001)', 'Cada página publicada'],
    output: 'CreativeBrief',
  },
  A7: {
    name: 'Estrategista de Anúncios',
    summary:
      'Transforma os criativos aprovados num plano de teste na Meta dentro do envelope de orçamento. Só propõe rascunhos PAUSADOS.',
    triggers: ['Seu pedido de plano de anúncios (PLB-ADS-001)'],
    output: 'AdTestPlan',
  },
  A8: {
    name: 'Analista de Insights',
    summary:
      'Explica por que os números mudaram: a retro de domingo, o funil e o cansaço dos criativos. Começa pela margem, nunca só pelo ROAS.',
    triggers: ['A retro semanal, todo domingo (agendador)'],
    output: 'InsightReport',
  },
  A9: {
    name: 'Redator de Retenção',
    summary:
      'Escreve os rascunhos dos fluxos de e-mail do Klaviyo (boas-vindas, carrinho, pós-compra, reconquista). Nada é enviado: você cola.',
    triggers: ['Seu pedido na tela E-mail'],
    output: 'RetentionDraft',
  },
  A10: {
    name: 'Instrutor',
    summary:
      'Transforma a sua queixa, ou o seu pedido de mudança, numa lição ou edição de texto que você aprova. Quando precisa de código, pede ao agente de código.',
    triggers: [
      'Você aprova a versão refeita de uma entrega que reportou',
      '"Pedir mudança" e "Criar agente" nesta tela',
    ],
    output: 'InstructorOutput',
  },
  A11: {
    name: 'Research (garimpo)',
    summary:
      'Garimpa e tria candidatos antes do Analista de Produto: relata fatos e portões de 1 a 5 com a fonte de cada um. A nota e a decisão são contas do código.',
    triggers: ['O lote da Descoberta (semanal ou manual), uma vez por lote, antes do A1'],
    output: 'ResearchReport',
  },
};

/** O que nenhum agente com LLM tem (INV-001): vale para todos e abre a lista "O que não tem" da ficha. */
export const NO_AGENT_HAS: readonly string[] = [
  'Credencial de escrita (Shopify, Meta, Klaviyo, WhatsApp, vídeo): só o executor tem',
  'Publicar, gastar ou apagar: só propõe, e você decide',
];
