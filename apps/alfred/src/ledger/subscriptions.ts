/**
 * Quem recebe cada tipo de evento (IMPLEMENTATION.md §6.1, passo 4). O despachante cria um job por assinante.
 * Cada milestone registra os seus consumidores aqui: no M0 não havia nenhum; o M1 acrescenta o sincronizador de catálogo; o
 * M2, o orquestrador (anda as execuções) e o motor de políticas (avalia as propostas); o M3, o executor (escreve o que foi
 * liberado, ADR-036) e o orquestrador também escuta o que o executor faz; o M4, os canais com o dono (ADR-039); o M5, o orquestrador
 * também escuta o pedido de criativos e o que acontece com cada vídeo, e o motor de criativos checa e manda auditar o vídeo que o X5
 * guardou e aplica o veredicto do Auditor (ADR-041); o M11, o vigia da lição (uma versão aprovada depois de uma queixa chama o Instrutor).
 */
import { EVENT_TYPES, type EventType } from '@homefy/contracts';
import { CHANNEL_QUEUES } from '../channels/queues';
import { CREATIVE_QUEUES } from '../creatives/queues';
import { EXECUTOR_QUEUES } from '../executors/queues';
import { LEARNING_QUEUES } from '../learning/queues';
import { CATALOG_QUEUES } from '../jobs/catalog/queues';
import { ORCHESTRATOR_QUEUES } from '../orchestrator/queues';
import { RETENTION_QUEUES } from '../retention/queues';
import { SOCIAL_QUEUES } from '../social/queues';

export interface Subscriber {
  /** Nome estável do consumidor: entra na `singletonKey` (`<id do evento>:<nome>`). */
  name: string;
  /** Fila de destino. Criada pelo migrador. */
  queue: string;
}

export type Subscriptions = Readonly<Record<EventType, readonly Subscriber[]>>;

/** Todo tipo do catálogo tem entrada (vazia, se ninguém o consome): nenhum evento fica sem decisão. */
export function makeSubscriptions(
  partial: Partial<Record<EventType, readonly Subscriber[]>> = {},
): Subscriptions {
  return Object.fromEntries(EVENT_TYPES.map((t) => [t, partial[t] ?? []])) as Subscriptions;
}

/** Todas as filas citadas, sem repetição (para o migrador criar e o despachante conferir). */
export function queuesOf(subscriptions: Subscriptions): string[] {
  return [
    ...new Set(Object.values(subscriptions).flatMap((subs) => subs.map((s) => s.queue))),
  ].sort();
}

const productSync: Subscriber = { name: 'catalog-product-sync', queue: CATALOG_QUEUES.product };
const inventorySync: Subscriber = {
  name: 'catalog-inventory-sync',
  queue: CATALOG_QUEUES.inventory,
};

const orchestrator: Subscriber = { name: 'orchestrator', queue: ORCHESTRATOR_QUEUES.events };
const policy: Subscriber = { name: 'policy-evaluate', queue: ORCHESTRATOR_QUEUES.policy };
const executor: Subscriber = { name: 'executor-run', queue: EXECUTOR_QUEUES.run };
const creativesJudge: Subscriber = { name: 'creatives-judge', queue: CREATIVE_QUEUES.advance };
const channelsInbound: Subscriber = { name: 'channels-inbound', queue: CHANNEL_QUEUES.inbound };
const channelsOutbound: Subscriber = { name: 'channels-outbound', queue: CHANNEL_QUEUES.outbound };
const learningWatcher: Subscriber = { name: 'learning-watcher', queue: LEARNING_QUEUES.events };
const retentionSignalWatcher: Subscriber = {
  name: 'retention-signal-watcher',
  queue: RETENTION_QUEUES.signal,
};

const socialWatcher: Subscriber = { name: 'social-comment-watcher', queue: SOCIAL_QUEUES.comment };
const postsReader: Subscriber = { name: 'social-posts-reader', queue: SOCIAL_QUEUES.posts };

export const SUBSCRIPTIONS: Subscriptions = makeSubscriptions({
  // M1: a Shopify avisou que um produto nasceu, mudou ou teve o estoque alterado. O worker relê o produto na loja.
  'shopify.product.created': [productSync],
  'shopify.product.updated': [productSync],
  'shopify.inventory.updated': [inventorySync],
  // M2: o orquestrador anda a execução quando o dono envia um produto, quando uma tarefa de agente termina, quando a política
  // decide, quando o dono decide (ou deixa expirar) e quando manda cancelar ou repetir. Cada handler relê o estado: o evento
  // só diz ONDE olhar.
  'product.submitted': [orchestrator],
  'agent.task.finished': [orchestrator, creativesJudge],
  // M12 (ADR-054 ponto 6): o planejador também lê a decisão, para avisar quando uma regra `auto_notice` libera sozinha (ads.pause).
  'policy.decided': [orchestrator, executor, channelsOutbound],
  'approval.decided': [orchestrator, executor, channelsOutbound, learningWatcher],
  'approval.expired': [orchestrator, channelsOutbound],
  'run.control_requested': [orchestrator],
  // M3: a proposta liberada chega ao executor (ele ignora o que não libera nada), e o orquestrador anda o passo `publish` quando
  // a escrita termina, falha ou é revertida (G-70).
  'action.succeeded': [orchestrator, channelsOutbound],
  'action.failed': [orchestrator, channelsOutbound],
  'action.rolled_back': [orchestrator, channelsOutbound],
  // M2: o E3 (motor de políticas, no alfred-api) avalia cada proposta nova (ADR-033).
  'proposal.created': [policy],
  // M4: a mensagem do dono que a Evolution entregou vira comando no `alfred-api` (ADR-039 ponto 3). O despachante só enfileira;
  // quem cumpre é o worker `channels.inbound`, pelos mesmos serviços das rotas HTTP.
  'message.received': [channelsInbound],
  // M4: o planejador de avisos ao dono (ADR-039 ponto 4) decide SE, QUANDO e O QUÊ mandar: o cartão que abriu, a decisão tomada em
  // outro canal, o vencimento, o resultado da ação, o kill switch que subiu, o limite estourado e a saúde dos componentes.
  'approval.requested': [channelsOutbound],
  'killswitch.changed': [channelsOutbound],
  'limit.breached': [channelsOutbound],
  'health.degraded': [channelsOutbound],
  'health.recovered': [channelsOutbound],
  // M5: o pedido de criativos abre a execução de `PLB-CREATIVE-001` (ADR-041 ponto 1), e tudo o que acontece com um vídeo acorda a
  // execução que o pediu: o motor do passo relê as linhas de `creatives` e diz se terminou. `page.published` só faz algo com
  // `autostart_after_publish` ligado (G-107). O motor de criativos (T-509) escuta `creative.ready` (checa o vídeo) e o fim da tarefa do
  // Auditor (aplica o veredicto); o `agent.task.finished` de um agente que não é o Auditor de um vídeo passa sem efeito.
  'creatives.requested': [orchestrator],
  'page.published': [orchestrator],
  'creative.ready': [orchestrator, creativesJudge],
  'creative.checked': [orchestrator],
  'creative.audited': [orchestrator],
  'creative.reviewed': [orchestrator, learningWatcher],
  'creative.failed': [orchestrator],
  // M6: o pedido do plano de teste de anúncios abre `PLB-ADS-001` (ADR-047 ponto 9); nada é criado na Meta por ele.
  'ads.plan.requested': [orchestrator],
  // M11 (ADR-049 §2): o vigia da lição lê cada aprovação de entrega (o rascunho colado, o cartão aprovado, o vídeo aprovado) e, se uma versão
  // anterior tinha queixa do dono, pede a lição ao Instrutor.
  'retention.draft.pasted': [learningWatcher],
  // M12 (ADR-055 §6): cada sinal da loja acorda o agendador; só a dúvida pré-venda vira rascunho de resposta (os outros só ficam no painel).
  'store.signal.received': [retentionSignalWatcher],
  // M15 (ADR-073): o comentário "I want" e a ligação de um post a um produto acordam o vigia social, que abre a resposta privada (sem modelo).
  'social.comment.received': [socialWatcher],
  'social.post.linked': [socialWatcher],
  // ADR-074: o "Atualizar agora" do dono acorda a leitura dos posts publicados.
  'social.posts.sync_requested': [postsReader],
});
