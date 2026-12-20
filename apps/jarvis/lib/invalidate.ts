/**
 * O SSE não carrega estado: cada evento só diz QUAIS consultas reler (IMPLEMENTATION.md §11.3). Uma única fonte de
 * verdade, a API. A tabela abaixo é a da Especificação; `ledger` e `overview` entram sempre porque o Núcleo mostra o
 * pulso do Ledger e o feed.
 */
import type { EventType, StreamEvent } from '@homefy/contracts';

export type QueryKey = readonly unknown[];

/** Em `BY_TYPE`, `'product'` quer dizer "o produto do evento" e `'product:*'`, "o detalhe de todo produto". */
const BY_TYPE: Partial<Record<EventType, readonly string[]>> = {
  // ADR-069 (T-1532): o Painel relê a cada pedido pago ou reembolso (os números de venda e de margem).
  'shopify.order.paid': ['dashboard'],
  'shopify.refund.created': ['dashboard'],
  // M1: o sincronizador mexeu no catálogo (carga, reconciliação noturna ou um produto): relê o Pipeline e os detalhes.
  'catalog.synced': ['products', 'product:*', 'dashboard'],
  // O produto enviado aparece no Pipeline na hora (§13.2), antes de o orquestrador mexer no estágio.
  'product.submitted': ['products', 'product'],
  'product.stage.changed': ['products', 'product', 'dashboard'],
  'run.control_requested': ['products', 'product'],
  // A resposta do orquestrador ao pedido (cumpriu ou recusou) é o que muda a tela de Execuções.
  'run.control_resolved': ['products', 'product'],
  'fact.verified': ['product'],
  // M2: estes eventos têm como assunto a tarefa, o artefato, a proposta ou o cartão, NÃO o produto, e o payload não diz de
  // qual produto são. O Jarvis relê então o detalhe de todo produto aberto (`product:*`): é barato, só as telas abertas
  // buscam de novo, e é o que mantém as abas Página, Fatos, Artefatos e Execuções em dia.
  'agent.task.started': ['product:*'],
  // A Biblioteca (M5b) lista cada versão da página (artefato) e cada vídeo: os mesmos eventos a mantêm em dia.
  'artifact.created': ['products', 'product:*', 'library'],
  'audit.verdict': ['products', 'product:*'],
  'proposal.created': ['product:*'],
  // A tela Agentes (M11) mostra o cartão de cada revisão quando a política o abre, e o que aconteceu com ele.
  'policy.decided': ['approvals', 'product:*', 'agents'],
  'approval.requested': ['approvals', 'product:*', 'agents'],
  'approval.decided': ['approvals', 'products', 'product:*', 'agents'],
  'approval.expired': ['approvals', 'products', 'product:*', 'agents'],
  // A ação e o anúncio também têm assunto próprio (`action`, `ad_entity`): o cartão da decisão mostra o andamento da execução.
  'action.started': ['approvals', 'ads', 'product:*'],
  'action.succeeded': ['approvals', 'ads', 'product:*'],
  'action.failed': ['approvals', 'ads', 'product:*'],
  'action.rolled_back': ['approvals', 'ads', 'product:*'],
  // A página no ar muda o Pipeline (estágio), as abas Publicações e Página e o que o cartão mostra.
  'page.published': ['approvals', 'products', 'product:*'],
  'ads.plan.requested': ['ads', 'products', 'product'],
  'ads.plan.proposed': ['ads', 'approvals', 'product:*'],
  'ads.shadow.proposed': ['ads'],
  'ads.shadow.answered': ['ads'],
  'ads.account.synced': ['ads', 'dashboard'],
  'ad.created_paused': ['ads', 'product:*'],
  'ad.activated': ['ads', 'product:*'],
  'ad.paused': ['ads', 'product:*'],
  'metrics.ingested': ['ads', 'dashboard'],
  // A tela Agentes (M11) mostra as últimas entregas e o custo de cada agente.
  'agent.task.finished': ['costs', 'product:*', 'agents', 'dashboard'],
  'killswitch.changed': ['governance'],
  'limit.breached': ['governance'],
  // O Pipeline mostra o estado da última sincronização: uma queda ou recuperação dela chega como `health.*`.
  'health.degraded': ['governance', 'products'],
  'health.recovered': ['governance', 'products'],
  // M5: os vídeos. Todos têm como assunto o vídeo (ou o produto, no pedido), e o payload não diz de qual produto: o Jarvis relê
  // as consultas de criativos (resumo, lista, detalhe, relatório) de uma vez, e o produto, que mostra o estágio e a aba Criativos.
  'creatives.requested': ['creatives', 'products', 'product'],
  'creative.planned': ['creatives', 'product:*'],
  'creative.ready': ['creatives', 'costs', 'library', 'dashboard'],
  'creative.checked': ['creatives'],
  'creative.audited': ['creatives', 'costs'],
  'creative.reviewed': ['creatives', 'product:*', 'library'],
  'creative.failed': ['creatives', 'product:*', 'library'],
  // M5a: o lote da Descoberta abre, ganha um candidato e fecha; a tela relê o lote mais recente (as duas coisas vêm numa consulta só).
  'discovery.batch.opened': ['discovery'],
  'discovery.candidate.found': ['discovery'],
  // M14 (ADR-057): o Research terminou a triagem do lote; a tela relê o lote (as notas e os descartados vêm com os candidatos).
  'discovery.research.completed': ['discovery'],
  'discovery.batch.closed': ['discovery'],
  // A porta 1: o dono escolheu candidatos (de outra aba ou da conversa); o lote mostra "Em andamento" e o Pipeline ganha o produto.
  'discovery.candidate.selected': ['discovery', 'products'],
  // O teto que o dono define muda a tela dos tetos e o que o Núcleo mostra do gasto.
  'limit.changed': ['limits', 'governance', 'dashboard'],
  // M7: conectar, girar, revogar ou testar uma credencial muda a tela Conexões (o valor nunca viaja no evento).
  // M11 (ADR-050): a sessão da Dreamina usa os mesmos eventos; a ficha dela relê junto.
  'credential.connected': ['credentials', 'dreamina'],
  'credential.rotated': ['credentials'],
  'credential.revoked': ['credentials', 'dreamina'],
  'credential.tested': ['credentials', 'dreamina'],
  'insight.report.created': ['insights'],
  // M7 (G-179): um rascunho de e-mail nasce ou o dono marca que colou no Klaviyo; a tela E-mail relê os rascunhos.
  'retention.draft.created': ['retention'],
  'retention.draft.pasted': ['retention'],
  // T-730: o rascunho no Klaviyo nasceu; a tela E-mail mostra o estado.
  'retention.klaviyo.drafted': ['retention'],
  // M15 (ADR-073): o comentário "I want", a ligação do post ao produto e o direct enviado; a tela Social relê.
  'social.comment.received': ['social'],
  'social.post.linked': ['social'],
  'social.post.unlinked': ['social'],
  'social.comment.replied': ['social'],
  // ADR-074: o pedido de leitura e a lista de posts publicados lida de novo.
  'social.posts.sync_requested': ['social'],
  'social.posts.synced': ['social'],
  // M11 (ADR-049): a queixa, a lição e as revisões. O cartão "Aprender isto?" nasce como proposta (`approvals`); aplicar ou rejeitar muda o
  // cartão; a queixa e o pedido de construção só entram no feed (o Ledger e o Núcleo, sempre relidos).
  // A tela Agentes (T-1108, T-1109) mostra os cartões, o histórico, os agentes criados e os pedidos de construção.
  'lesson.proposed': ['approvals', 'agents'],
  'agent.revision.proposed': ['approvals', 'agents'],
  'agent.revision.applied': ['approvals', 'agents'],
  'agent.revision.rejected': ['approvals', 'agents'],
  'agent.created': ['agents'],
  'agent.disabled': ['agents'],
  'agent.enabled': ['agents'],
  'agent.requested': ['agents'],
  'build.requested': ['agents'],
  // M11 (ADR-051): a tela Ajustes relê a versão, o pedido e a saúde; um aparelho novo muda a lista de passkeys.
  'system.update_requested': ['system'],
  'system.updated': ['system'],
  'system.update_rolled_back': ['system'],
  'auth.passkey_registered': ['auth'],
  // M13 (ADR-056): a lista de e-mails do domínio e o estado do portão (tela Ajustes → Acesso pelo domínio).
  'access.gate.allowed': ['access'],
  'access.gate.denied': ['access'],
  'access.allowlist_changed': ['access'],
  // M4: a conversa com o Alfred no WhatsApp (a gaveta) e os briefings. O bloco `channels` do Núcleo já vem de `overview`.
  'message.received': ['messages'],
  'message.sent': ['messages'],
  'briefing.sent': ['messages'],
};

/** As consultas cujos eventos também mudam o System Control (M12; ADR-054 ponto 2). */
const DEPARTMENT_SOURCES: ReadonlySet<string> = new Set([
  'approvals',
  'ads',
  'creatives',
  'discovery',
  'library',
  'retention',
  'products',
]);

export function invalidationsFor(event: Pick<StreamEvent, 'type' | 'subject'>): QueryKey[] {
  const keys: QueryKey[] = [['ledger'], ['overview']];
  const names = BY_TYPE[event.type] ?? [];
  // M12: o System Control (`departments`) mostra os cartões abertos e os números de cada área: relê junto com o que os muda.
  if (names.some((name) => DEPARTMENT_SOURCES.has(name))) keys.push(['departments']);
  for (const name of names) {
    if (name === 'product') {
      if (event.subject.type === 'product') keys.push(['product', event.subject.id]);
    } else if (name === 'product:*') {
      keys.push(['product']);
    } else {
      keys.push([name]);
    }
  }
  return keys;
}
