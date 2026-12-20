/**
 * Evento do Ledger em linguagem natural (IMPLEMENTATION.md §13.1, rodapé do Núcleo). O payload é conferido contra o
 * schema do tipo (o mesmo contrato da Alfred); se não bater, cai numa linha genérica em vez de mostrar dado cru.
 */
import {
  microsToCentsCeil,
  type EventPayload,
  type EventType,
  type StreamEvent,
} from '@homefy/contracts';
import type { AccessGateDenialReason } from '@homefy/contracts/access';
import { formatBytes, formatCents, formatMicroUsd } from './format';
import { CONTROL_COMMAND_LABEL, CONTROL_REFUSAL_TEXT } from './product-engine';
import { LEVEL_LABEL } from './killswitch';
import { STAGE_LABEL } from './pipeline';

export type Tone = 'neutral' | 'warn' | 'alert';
export interface EventDescription {
  text: string;
  tone: Tone;
}

const ACTOR: Record<string, string> = {
  operator: 'Você',
  system: 'Sistema',
  shopify: 'Shopify',
  meta: 'Meta',
  tiktok: 'TikTok',
};
export const actorLabel = (actor: string): string =>
  Object.hasOwn(ACTOR, actor)
    ? (ACTOR[actor] as string)
    : actor.replace(/^(agent|engine|executor):/, '');

/** Por que a DM não saiu (ADR-073 ponto 5), na voz do dono. */
const SOCIAL_SKIP: Record<string, string> = {
  no_link: 'post sem ligação aprovada',
  too_old: 'comentário antigo demais',
  daily_cap: 'teto do dia atingido',
  credential_missing: 'sem token de envio',
  meta_rejected: 'a Meta recusou',
  meta_unexpected: 'resposta da Meta fora do contrato',
};

const DECISION: Record<string, string> = {
  approve: 'aprovada',
  reject: 'rejeitada',
  defer: 'adiada',
};
const TASK_STATUS: Record<string, string> = {
  succeeded: 'concluída',
  invalid_output: 'saída inválida',
  budget_exceeded: 'estourou o orçamento',
  error: 'erro',
};
const ARTIFACT: Record<string, string> = {
  intel_brief: 'relatório de inteligência',
  evidence_pack: 'pacote de evidências',
  strategy: 'estratégia',
  copy: 'texto',
  html: 'página (HTML)',
  creative_brief: 'briefing de criativo',
};
const REVISION_KIND: Record<string, string> = {
  lesson: 'lição',
  edit: 'edição',
  create: 'criação',
  disable: 'desativação',
  enable: 'reativação',
};
/** Por que o portão recusou (a lista fechada de `@homefy/contracts/access`), em português. */
const GATE_DENIAL: Record<AccessGateDenialReason, string> = {
  no_allowlist: 'nenhum e-mail permitido em Ajustes',
  email_not_allowed: 'e-mail fora da lista',
  email_not_verified: 'e-mail não verificado pelo Google',
  state_invalid: 'o pedido de entrada não conferiu',
  state_expired: 'o pedido de entrada venceu',
  provider_error: 'o Google não concluiu a entrada',
  token_exchange_failed: 'a troca do código falhou',
  token_invalid: 'a resposta do Google não passou na conferência',
  nonce_mismatch: 'a resposta do Google não conferiu',
};

const REQUEST_KIND: Record<string, string> = {
  change: 'uma mudança',
  create: 'um agente novo',
  run: 'uma resposta',
};
const POLICY: Record<string, string> = {
  ALLOW: 'liberada',
  REQUIRE_APPROVAL: 'pede a sua aprovação',
  DENY: 'negada',
};

/** O número que identifica o recurso numa GID da Shopify (`gid://shopify/Product/123` → `123`). */
const gidTail = (gid: string): string => gid.split('/').at(-1) ?? gid;

/** Quem sincronizou o catálogo, pelo assunto do evento `catalog.synced` (a Alfred grava `shopify:<tipo>`). */
const SYNC_LABEL: Record<string, string> = {
  'shopify:full': 'Carga do catálogo',
  'shopify:reconcile': 'Reconciliação noturna',
  'shopify:product': 'Produto sincronizado',
};

/** 184 → "3 min 4 s"; menos de um minuto → "42 s". */
const spoken = (seconds: number): string =>
  seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

const level = (n: number): string => LEVEL_LABEL[n as keyof typeof LEVEL_LABEL] ?? String(n);
const SHADOW_ACTION_TEXT: Record<
  'pause' | 'scale_up' | 'scale_hold' | 'request_creative' | 'promote' | 'check_tracking',
  string
> = {
  pause: 'pausaria um conjunto',
  scale_up: 'aumentaria a verba de um conjunto',
  scale_hold: 'seguraria a verba de um conjunto',
  request_creative: 'pediria criativo novo',
  promote: 'marcaria um conjunto como candidato a escalar',
  check_tracking: 'pediria para conferir o rastreio',
};
const SHADOW_ANSWER_TEXT: Record<'agree' | 'disagree' | 'defer', string> = {
  agree: 'concordo',
  disagree: 'não concordo',
  defer: 'adiado',
};

const neutral = (text: string): EventDescription => ({ text, tone: 'neutral' });
const warn = (text: string): EventDescription => ({ text, tone: 'warn' });
const alert = (text: string): EventDescription => ({ text, tone: 'alert' });

type Describer<T extends EventType> = (p: EventPayload<T>, e: StreamEvent) => EventDescription;
type Describers = { [T in EventType]: Describer<T> };

const DESCRIBERS: Describers = {
  'shopify.product.created': (_p, e) =>
    neutral(`Shopify: produto novo (#${gidTail(e.subject.id)})`),
  'shopify.product.updated': (_p, e) =>
    neutral(`Shopify: produto atualizado (#${gidTail(e.subject.id)})`),
  'shopify.order.paid': (p) =>
    neutral(
      `Pedido pago: ${formatCents(p.totalCents)} em ${p.lines.length} ${p.lines.length === 1 ? 'item' : 'itens'}`,
    ),
  'shopify.refund.created': (p) => warn(`Reembolso de ${formatCents(p.amountCents)} no pedido`),
  'shopify.inventory.updated': (p) => neutral(`Estoque atualizado: ${p.available} unidades`),
  'catalog.synced': (p, e) => {
    const label = SYNC_LABEL[e.subject.id] ?? 'Catálogo sincronizado';
    const { created, updated, removed } = p.diff;
    return neutral(
      created + updated + removed === 0
        ? `${label}: ${p.productsTotal} produtos, nenhuma diferença`
        : `${label}: ${p.productsTotal} produtos (${created} novos, ${updated} atualizados, ${removed} removidos)`,
    );
  },
  'product.submitted': (p) =>
    neutral(
      p.sourceMode === 'proactive_discovery'
        ? `Descoberta trouxe um produto: ${p.supplier} (${p.market})`
        : `Você enviou um produto: ${p.supplier} (${p.market})`,
    ),
  'product.stage.changed': (p, e) =>
    p.from === null
      ? neutral(`Produto novo no pipeline (${STAGE_LABEL[p.to]}): ${p.reason}`)
      : neutral(`Produto ${e.subject.id}: ${p.from} → ${p.to} (${p.reason})`),
  'discovery.batch.opened': (p) =>
    neutral(
      `Descoberta: busca ${p.trigger === 'weekly' ? 'semanal' : 'manual'} aberta (alvo ${p.target})`,
    ),
  'discovery.candidate.found': (p) =>
    p.status === 'recommended'
      ? neutral(`Descoberta achou: ${p.title}${p.score === null ? '' : ` — nota ${p.score}`}`)
      : p.status === 'needs_data'
        ? warn(`Descoberta: ${p.title} precisa de um dado`)
        : neutral(`Descoberta descartou: ${p.title}`),
  'discovery.research.completed': (p) =>
    p.ran
      ? neutral(
          `Research triou ${p.pool} candidatos: ${p.proceed} valem testar, ${p.investigate} para investigar, ${p.stopped} descartados`,
        )
      : warn(`Descoberta: ${p.reason ?? 'o Research não rodou'}`),
  'discovery.batch.closed': (p) =>
    p.status === 'failed'
      ? alert(`Descoberta falhou${p.shortReason ? `: ${p.shortReason}` : ''}`)
      : p.shortReason
        ? warn(`Descoberta fechou menor: ${p.recommended} de ${p.found} — ${p.shortReason}`)
        : neutral(`Descoberta fechou: ${p.recommended} recomendados de ${p.found}`),
  'discovery.candidate.selected': (p) =>
    neutral(
      `Você escolheu na Descoberta: ${p.title}${p.unitCostCents === null ? ' (sem custo: o A1 vai pedir)' : ''}`,
    ),
  'run.control_requested': (p) =>
    neutral(
      `Você mandou ${p.command === 'retry' ? 'repetir' : 'cancelar'} a execução ${p.runId.slice(0, 8)}${p.note ? `: ${p.note}` : ''}`,
    ),
  'run.control_resolved': (p) =>
    p.applied
      ? neutral(
          `Pedido cumprido: a execução ${p.runId.slice(0, 8)} foi ${p.command === 'cancel' ? 'cancelada' : 'refeita'}`,
        )
      : warn(
          `Pedido de ${CONTROL_COMMAND_LABEL[p.command]} recusado: ${p.reason ? CONTROL_REFUSAL_TEXT[p.reason] : 'sem motivo informado'}`,
        ),
  'fact.verified': (p) => neutral(`Você confirmou o fato ${p.key}`),
  'agent.task.started': (p) => neutral(`${p.agent} começou uma tarefa (${p.model})`),
  'agent.task.finished': (p) => {
    const text = `${p.agent} terminou: ${TASK_STATUS[p.status] ?? p.status} · custo ${formatMicroUsd(p.costUsdMicros)}`;
    return p.status === 'succeeded' ? neutral(text) : warn(text);
  },
  'artifact.created': (p) => neutral(`Novo ${ARTIFACT[p.kind] ?? p.kind}, versão ${p.version}`),
  'audit.verdict': (p) => {
    const text = `Auditor: ${p.verdict} (${p.issues.length} ${p.issues.length === 1 ? 'problema' : 'problemas'})`;
    return p.verdict === 'PASS' ? neutral(text) : warn(text);
  },
  'proposal.created': (p) => neutral(`Proposta: ${p.actionType} (risco ${p.risk})`),
  'policy.decided': (p) => {
    const text = `Política: proposta ${POLICY[p.decision] ?? p.decision} (${p.ruleIds.join(', ')})`;
    return p.decision === 'DENY' ? warn(text) : neutral(text);
  },
  'approval.requested': (p) => warn(`Aprovação #${p.shortCode} espera por você`),
  'approval.decided': (p) =>
    neutral(`Aprovação #${p.shortCode} ${DECISION[p.decision] ?? p.decision} (${p.via})`),
  'approval.expired': (p) => warn(`Aprovação #${p.shortCode} expirou sem resposta`),
  'action.started': (p) => neutral(`Ação iniciada (${p.executor})`),
  'action.succeeded': () => neutral('Ação concluída'),
  'action.failed': (p) => alert(`Ação falhou: ${p.error}`),
  'action.rolled_back': () => warn('Ação revertida'),
  'page.published': (_p, e) => neutral(`Página publicada (produto ${e.subject.id})`),
  'creatives.requested': (p) =>
    neutral(
      p.providers.length > 1
        ? 'Rodada de criativos pedida (bake-off entre dois provedores)'
        : 'Rodada de criativos pedida',
    ),
  'creative.planned': (p) => neutral(`Vídeo planejado: ${p.name}`),
  'creative.ready': (p) =>
    neutral(`Criativo pronto · custo ${formatCents(microsToCentsCeil(p.costUsdMicros))}`),
  'creative.checked': (p) =>
    p.passed
      ? neutral('Checagens do criativo: todas passaram')
      : warn(
          `Checagens do criativo: ${p.failed.length} falharam e ${p.unknown.length} ficaram sem resposta`,
        ),
  'creative.audited': (p) =>
    p.verdict === 'PASS'
      ? neutral('Auditor aprovou o criativo')
      : warn(`Auditor devolveu ${p.verdict} no criativo (${p.issueCount} problemas)`),
  'creative.reviewed': (p) =>
    p.decision === 'rejected'
      ? warn(`Criativo rejeitado ${p.via === 'auto' ? 'automaticamente' : 'por você'}`)
      : p.decision === 'appealed'
        ? neutral('Você apelou do veredicto do Auditor: o criativo voltou para a revisão')
        : neutral(
            p.via === 'auto'
              ? 'Criativo aprovado sem amostra (checagens e Auditor passaram)'
              : 'Criativo aprovado por você',
          ),
  'creative.failed': (p) => warn(`Criativo não foi gerado: ${p.message}`),
  'page.asset.planned': (p) => neutral(`Imagem da página planejada: ${p.slot} (${p.kind})`),
  'page.asset.generated': (p) =>
    neutral(`Imagem da página pronta · custo ${formatCents(microsToCentsCeil(p.costUsdMicros))}`),
  'page.asset.failed': (p) => warn(`Imagem da página não foi gerada: ${p.message}`),
  'page.assets.approved': (p) =>
    neutral(
      `Imagens da página: ${p.approvedAssetIds.length} aprovadas e ${p.rejectedAssetIds.length} rejeitadas`,
    ),
  'ad.created_paused': (p) => neutral(`Anúncio criado pausado (${p.platform}, ${p.level})`),
  'ad.activated': (p) => warn(`Anúncio ativado (${p.platform}, ${p.level})`),
  'ad.paused': (p) => neutral(`Anúncio pausado (${p.platform}, ${p.level})`),
  'ads.plan.requested': () => neutral('Você pediu o plano de teste de anúncios'),
  'ads.plan.proposed': (p) =>
    neutral(
      `Plano de teste de anúncios proposto (${p.verdict === 'firm' ? 'firme' : p.verdict === 'provisional' ? 'provisório' : 'falta dado'}): ${p.adSets} conjuntos, ${formatCents(p.dailyBudgetCents)} por dia`,
    ),
  'ads.shadow.proposed': (p) =>
    warn(`Em sombra, o Alfred ${SHADOW_ACTION_TEXT[p.action]} (regra ${p.rule}); nada foi feito`),
  'ads.shadow.answered': (p) =>
    neutral(`Sua resposta ao que o Alfred faria: ${SHADOW_ANSWER_TEXT[p.answer]}`),
  'ads.account.synced': (p) =>
    p.ingestible
      ? neutral(`Conta de anúncios ${p.accountExternalId} lida (${p.currency})`)
      : warn(
          `Conta de anúncios ${p.accountExternalId} em ${p.currency}: falta registrar a taxa para ler`,
        ),
  'metrics.ingested': (p) => neutral(`Métricas de ${p.platform} em ${p.date}: ${p.rows} linhas`),
  'rule.fired': (p) => warn(`Regra ${p.rule} disparou em ${p.entity}`),
  'killswitch.changed': (p) => {
    const text = `Kill switch: ${level(p.from)} → ${level(p.to)} · ${p.reason}`;
    return p.to > p.from ? alert(text) : neutral(text);
  },
  'limit.breached': (p) => alert(`Limite ${p.limitKey} estourado: ${p.observed} (teto ${p.value})`),
  'limit.changed': (p) =>
    neutral(
      p.from === null
        ? `Teto ${p.limitKey} definido: ${p.to}`
        : `Teto ${p.limitKey} alterado de ${p.from} para ${p.to}`,
    ),
  'credential.connected': (p) =>
    p.service === 'dreamina'
      ? neutral('Dreamina conectada (sessão no executor)')
      : neutral(`Credencial conectada: ${p.service} · ${p.field} (versão ${p.version ?? '?'})`),
  'credential.rotated': (p) =>
    neutral(`Credencial girada: ${p.service} · ${p.field} (versão ${p.toVersion})`),
  'credential.revoked': (p) =>
    p.service === 'dreamina'
      ? warn(
          p.reason === 'switch' ? 'Dreamina: saiu para trocar de conta' : 'Dreamina desconectada',
        )
      : warn(`Credencial revogada: ${p.service} · ${p.field}`),
  'credential.tested': (p) =>
    p.service === 'dreamina'
      ? p.ok
        ? neutral('Dreamina testada: respondeu')
        : warn(`Dreamina testada: falhou — ${p.message}`)
      : p.ok
        ? neutral(`Conexão testada: ${p.service} · ${p.field} respondeu`)
        : warn(`Conexão testada: ${p.service} · ${p.field} falhou — ${p.message}`),
  'insight.report.created': (p) => neutral(`Retro pronta: ${p.headline}`),
  'retention.draft.created': (p) =>
    neutral(`Rascunho de e-mail pronto: ${p.flow} v${p.version} (${p.emails} e-mails)`),
  'retention.draft.pasted': (p) => neutral(`Você colou no Klaviyo: ${p.flow} v${p.version}`),
  'retention.klaviyo.drafted': (p) =>
    neutral(
      p.mode === 'real'
        ? `Rascunho criado no Klaviyo (${p.campaignId ? 'campanha' : `${p.templateIds.length} templates`}): nada foi enviado`
        : 'Rascunho criado no Klaviyo falso (teste)',
    ),
  // M12 (ADR-055 §6; T-1211): sinais da loja e a resposta pré-venda (envio sempre falso).
  'store.signal.received': (p) => neutral(`Sinal da loja: ${p.kind}`),
  'retention.reply.drafted': () => neutral('Rascunho de resposta'),
  'retention.reply.sent': () => neutral('Resposta enviada (falso)'),
  // M15 (ADR-073): comentário vira DM. Sem texto do comentário nem nome de quem comentou.
  'social.post.linked': (p) => neutral(`Post ligado a um produto (${p.platform})`),
  'social.post.unlinked': (p) => neutral(`Post desligado (${p.platform}): as DMs dele param`),
  'social.comment.received': (p) =>
    neutral(p.matched ? `Comentário com a palavra (${p.platform})` : `Comentário (${p.platform})`),
  'social.dm.sent': (p) =>
    neutral(p.mode === 'real' ? 'DM com o link enviada' : 'DM com o link enviada (falso)'),
  'social.dm.skipped': (p) => warn(`DM não saiu: ${SOCIAL_SKIP[p.reason] ?? p.reason}`),
  'social.reply.posted': (p) =>
    neutral(p.mode === 'real' ? 'Resposta pública publicada' : 'Resposta pública (falso)'),
  // M12 (ADR-055 §2 e §3): "Ajustar" uma entrega.
  'delivery.adjusted': (p) =>
    warn(
      `Você pediu um ajuste${p.agent === null ? '' : ` ao ${p.agent}`} (round ${p.round}): volta para refazer`,
    ),
  // M11 (ADR-049): o aprendizado e o estúdio de agentes.
  'feedback.reported': (p) =>
    warn(`Você reportou uma falha${p.agent === null ? '' : ` do ${p.agent}`}: volta para refazer`),
  'lesson.proposed': (p) => neutral(`Lição proposta para o ${p.agent}: ${p.rule}`),
  'agent.revision.proposed': (p) =>
    neutral(`Mudança proposta no ${p.agent} (${REVISION_KIND[p.kind]}): espera a sua aprovação`),
  'agent.revision.applied': (p) =>
    neutral(
      p.revertsRevisionId === null
        ? `Mudança aplicada no ${p.agent} (${REVISION_KIND[p.kind]})`
        : `Mudança desfeita no ${p.agent}`,
    ),
  'agent.revision.rejected': (p) =>
    p.reason === 'regression'
      ? warn(`Mudança no ${p.agent} não aplicada: um caso antigo voltou a falhar`)
      : neutral(`Você recusou a mudança no ${p.agent} (${REVISION_KIND[p.kind]})`),
  'agent.created': (p) => neutral(`Agente criado: ${p.agentId} (${p.slug})`),
  'agent.disabled': (p) => warn(`Agente desativado: ${p.agentId} (nada foi apagado)`),
  'agent.enabled': (p) => neutral(`Agente reativado: ${p.agentId}`),
  'agent.requested': (p) =>
    neutral(
      `Você pediu ${REQUEST_KIND[p.kind]}${p.agent === null ? '' : ` ao ${p.agent}`} na tela Agentes`,
    ),
  'build.requested': (p) => neutral(`Pedido ao agente de código: ${p.title}`),
  // M11 (ADR-051): atualizar pela tela e o primeiro acesso.
  'system.update_requested': (p) =>
    neutral(`Você pediu a atualização para a versão ${p.targetVersion}`),
  'system.updated': (p) => neutral(`Sistema atualizado: ${p.fromVersion} → ${p.toVersion}`),
  'system.update_rolled_back': (p) =>
    warn(
      p.restored
        ? `Atualização para ${p.targetVersion} não ficou: segue na ${p.fromVersion}`
        : `Atualização para ${p.targetVersion} falhou e a volta também: veja Ajustes`,
    ),
  'auth.invite_issued': (p) =>
    neutral(
      `${p.kind === 'invite' ? 'Convite de acesso' : 'Código de acesso'} emitido (${p.via === 'cli' ? 'no servidor' : 'por você'})`,
    ),
  'auth.passkey_registered': (p) =>
    neutral(
      `Aparelho novo com passkey (${p.via === 'invite' ? 'pelo convite' : p.via === 'session' ? 'pelos Ajustes' : 'pelo código'})`,
    ),
  // M13 (ADR-056): o portão Google do domínio. Nunca o e-mail inteiro (o Ledger só leva o mascarado).
  'access.gate.allowed': (p) => neutral(`Entrada pelo domínio liberada (${p.emailMasked})`),
  'access.gate.denied': (p) =>
    warn(
      `Entrada pelo domínio recusada${p.emailMasked === null ? '' : ` (${p.emailMasked})`}: ${GATE_DENIAL[p.reason]}`,
    ),
  'access.allowlist_changed': (p) =>
    neutral(
      p.count === 0
        ? 'Lista de e-mails do domínio esvaziada: ninguém entra pelo domínio'
        : `Lista de e-mails do domínio mudou (${p.count})`,
    ),
  'message.received': (p) => neutral(`Mensagem recebida (${p.channel})`),
  'message.sent': (p) => neutral(`Mensagem enviada (${p.channel})`),
  'health.degraded': (p) => warn(`${p.component} degradado: ${p.detail}`),
  'health.recovered': (p) => neutral(`${p.component} recuperado: ${p.detail}`),
  'channel.webhook_registered': (p) =>
    neutral(`Webhook do WhatsApp registrado na instância ${p.instance}`),
  'briefing.sent': (p) =>
    neutral(`Briefing ${p.kind === 'morning' ? 'da manhã' : 'da noite'} enviado (${p.period})`),
  'voice.session.started': (p) =>
    neutral(`Conversa por voz iniciada${p.mode === 'fake' ? ' (simulada)' : ''}`),
  'voice.wake': (p) =>
    neutral(`Chamado pela palavra «Jarvis» (${p.model}, ${Math.round(p.score * 100)}%)`),
  'owner.attachment.received': (p) =>
    neutral(`Anexo recebido: ${p.kind === 'image' ? 'imagem' : 'vídeo'} (${formatBytes(p.bytes)})`),
  'voice.session.ended': (p) =>
    neutral(
      `Conversa por voz encerrada${p.endedBy === 'expired' ? ' pelo prazo' : ''}: ${spoken(p.seconds)} · custo estimado ${formatMicroUsd(p.costUsdMicros)}`,
    ),
};

export function describeEvent(event: StreamEvent): EventDescription {
  // O payload vem do nosso Ledger, já validado na escrita (`emit`): o feed não precisa revalidá-lo com o catálogo inteiro — fazê-lo arrastaria TODOS
  // os schemas para o pacote da home e estouraria o orçamento de JS (G-175: o navegador lê a LISTA, não os schemas; INV-023). Lê os campos direto.
  try {
    const describe = DESCRIBERS[event.type] as
      ((p: unknown, e: StreamEvent) => EventDescription) | undefined;
    if (describe === undefined) throw new Error('tipo sem descritor');
    return describe(event.payload, event);
  } catch {
    return neutral(`Evento ${event.type} (${event.subject.type}:${event.subject.id})`);
  }
}
