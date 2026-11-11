/**
 * O texto que o Alfred escreve ao dono no WhatsApp (ADR-039; Blueprint Anexo E; IMPLEMENTATION.md §10.4). Funções PURAS: o mesmo
 * dado dá o mesmo texto, sem relógio nem banco (o "agora" e o fuso entram por parâmetro), então o texto é testado por igualdade.
 *
 * Três regras valem em todo texto daqui:
 *  - dinheiro é inteiro em centavos de USD até o último instante e só vira "US$ 1.234,56" na borda (INV-010);
 *  - todo horário é do relógio do dono (`TZ_OPERATOR`), nunca UTC (INV-010);
 *  - o que um agente escreveu (a justificativa de uma proposta, o título de um produto) é DADO: entra no texto cortado e em linha
 *    única, nunca como instrução (INV-004). Quem lê é o dono, não um modelo.
 */
import type { ApprovalCard } from '@homefy/contracts';
import { cardOffersAdjust, isApprovalOnlyAction } from '@homefy/contracts/proposals';
import { addDays, localDate, zonedParts } from '@homefy/core';

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** `1234567` centavos → `US$ 12.345,67`. Só inteiros: nada de ponto flutuante com dinheiro (INV-010). */
export function formatUsd(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}US$ ${whole},${pad2(abs % 100)}`;
}

/**
 * Micro-dólares (o custo de IA) → `US$ 0,00`. Arredonda PARA CIMA ao centavo: o gasto nunca aparece menor do que é, e um gasto
 * de fração de centavo aparece como US$ 0,01 em vez de sumir.
 */
export function formatMicros(micros: number): string {
  return formatUsd(Math.floor((micros + 9_999) / 10_000));
}

/** `hoje às 18:00`, `amanhã às 08:30` ou `17/10 às 18:00`, no relógio de `timeZone`. */
export function formatWhen(instant: Date, timeZone: string, now: Date): string {
  const p = zonedParts(instant, timeZone);
  const hm = `${pad2(p.hour)}:${pad2(p.minute)}`;
  const day = localDate(instant, timeZone);
  const today = localDate(now, timeZone);
  if (day === today) return `hoje às ${hm}`;
  if (day === addDays(today, 1)) return `amanhã às ${hm}`;
  if (day === addDays(today, -1)) return `ontem às ${hm}`;
  return `${pad2(p.day)}/${pad2(p.month)} às ${hm}`;
}

/** `3 h`, `45 min`, `2 d`: quanto tempo faz (ou falta) entre dois instantes, sem sinal. */
export function formatSpan(from: Date, to: Date): string {
  const minutes = Math.max(0, Math.round(Math.abs(to.getTime() - from.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} d`;
}

/** Uma linha só, sem quebras nem espaços repetidos, cortada no tamanho (com reticências). */
export function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** O teto do corpo de uma mensagem (o banco recusa mais que 4000). */
export const MAX_MESSAGE_CHARS = 4000;

/** Corta uma mensagem longa demais no teto, avisando que foi cortada. */
const CUT_NOTICE = '\n… (mensagem cortada; veja o resto no Jarvis)';
export function fitMessage(text: string): string {
  if (text.length <= MAX_MESSAGE_CHARS) return text;
  return `${text.slice(0, MAX_MESSAGE_CHARS - CUT_NOTICE.length).trimEnd()}${CUT_NOTICE}`;
}

const RISK: Record<ApprovalCard['risk'], string> = { low: 'baixo', medium: 'médio', high: 'alto' };
export const riskLabel = (risk: ApprovalCard['risk']): string => RISK[risk];

/** O que a ação é, em português curto. Tipo sem rótulo próprio aparece pelo nome técnico (nunca some). */
export function actionLabel(actionType: string): string {
  switch (actionType) {
    case 'shopify.publish_page':
      return 'publicar a página do produto';
    case 'shopify.update_description':
      return 'atualizar a descrição do produto';
    case 'shopify.revert_page':
      return 'reverter uma publicação';
    case 'shopify.create_draft_product':
      return 'criar o rascunho do produto na loja (clientes não veem)';
    case 'video.generate':
      return 'gerar um vídeo de criativo';
    case 'creatives.approve_round':
      return 'aprovar a rodada de criativos';
    case 'research.approve_competitors':
      return 'escolher os concorrentes a seguir';
    case 'page.approve_assets':
      return 'escolher as imagens da página';
    case 'image.generate':
      return 'gerar uma imagem da página';
    case 'agent.apply_revision':
      return 'aprender uma lição';
    case 'agent.owner_decision':
      return 'decidir o que um agente seu propôs';
    case 'product.resolve_outcome':
      return 'resolver o que travou o produto';
    default:
      return actionType;
  }
}

/**
 * O que o Alfred diz logo depois de um "aprovado", pelo texto (WhatsApp) ou pela fala. Para quase toda ação ele vai executar e avisar;
 * para a rodada de criativos a aprovação É o efeito (ADR-043): não há o que executar, os vídeos começam e a revisão é no Jarvis.
 */
export function afterApproval(actionType: string, channel: 'text' | 'voice'): string {
  if (actionType === 'research.approve_competitors') {
    return 'Concorrentes liberados: leio só as páginas deles. O resultado aparece na tela Descoberta do Jarvis.';
  }
  if (actionType === 'page.approve_assets') {
    return 'Imagens liberadas: só as que você marcou entram na página. Veja todas na Biblioteca do Jarvis.';
  }
  if (actionType === 'agent.apply_revision') {
    return 'Lição aplicada: vale a partir da próxima tarefa do agente. Para desfazer, use o Jarvis.';
  }
  if (actionType === 'agent.owner_decision') {
    return 'Decisão registrada. Nada foi executado: o agente só propôs.';
  }
  if (actionType === 'product.resolve_outcome') {
    return 'Pedi a repetição da execução do produto. Se ainda faltar o dado, o analista para de novo e você recebe outro cartão.';
  }
  if (isApprovalOnlyAction(actionType)) {
    return 'Rodada liberada: os vídeos começam agora. A revisão fica na tela Criativos do Jarvis.';
  }
  return channel === 'voice'
    ? 'Vou executar e aviso no WhatsApp quando terminar.'
    : 'Vou executar e aviso quando terminar.';
}

const VIA: Record<NonNullable<ApprovalCard['decidedVia']>, string> = {
  jarvis: 'no Jarvis',
  whatsapp: 'pelo WhatsApp',
  voice: 'por voz',
};

const STATUS_TEXT: Record<ApprovalCard['status'], string> = {
  pending_policy: 'em avaliação pela política',
  allowed: 'liberado pela política',
  awaiting_approval: 'aberto, esperando você',
  approved: 'aprovado, esperando a execução',
  denied: 'anulado pela política: nada foi feito',
  rejected: 'rejeitado: nada será feito',
  expired: 'vencido: nada foi feito',
  executing: 'em execução',
  executed: 'executado',
  failed: 'a execução falhou',
  rolled_back: 'revertido',
};

/** `aprovado no Jarvis`, `adiado pelo WhatsApp`... a decisão do dono, ou o estado da proposta quando ele não decidiu. */
export function describeOutcome(card: ApprovalCard): string {
  if (card.decision !== null && card.decidedVia !== null && card.status === 'awaiting_approval') {
    return `adiado ${VIA[card.decidedVia]} e ainda aberto`;
  }
  // Uma ação cujo efeito é a própria aprovação (a rodada de criativos) não espera execução nenhuma.
  const base =
    card.status === 'approved' && isApprovalOnlyAction(card.actionType)
      ? card.actionType === 'research.approve_competitors'
        ? 'aprovado: os concorrentes estão liberados'
        : card.actionType === 'page.approve_assets'
          ? 'aprovado: as imagens estão liberadas'
          : card.actionType === 'product.resolve_outcome'
            ? 'aprovado: a execução vai rodar de novo'
            : card.actionType === 'agent.apply_revision'
              ? 'aprovado: a lição foi aplicada'
              : card.actionType === 'agent.owner_decision'
                ? 'aprovado: a sua decisão ficou registrada'
                : 'aprovado: a rodada está liberada'
      : STATUS_TEXT[card.status];
  if (card.decision === 'approve' && card.decidedVia !== null && card.status !== 'denied') {
    return `${base} (aprovado ${VIA[card.decidedVia]})`;
  }
  if (card.decision === 'reject' && card.decidedVia !== null) {
    return `${base} (${VIA[card.decidedVia]})`;
  }
  return base;
}

/** A pergunta do cartão de uma revisão de agente, pelo tipo (T-1108, T-1109). */
const REVISION_QUESTION: Record<'lesson' | 'edit' | 'create' | 'disable' | 'enable', string> = {
  lesson: 'Aprender isto?',
  edit: 'Aplicar esta mudança?',
  create: 'Criar este agente?',
  disable: 'Desativar este agente?',
  enable: 'Reativar este agente?',
};

/** A linha "Dados:" do cartão: o que o dono precisa ver para decidir, só do que o banco sabe. */
function dataLine(card: ApprovalCard): string | null {
  if (card.summary.kind === 'publish_page') {
    const parts: string[] = [];
    if (card.summary.bytes !== null) {
      parts.push(`página de ${Math.max(1, Math.round(card.summary.bytes / 1024))} KB`);
    }
    if (card.summary.sections.length > 0) parts.push(`${card.summary.sections.length} seções`);
    const verdict = card.summary.verdict;
    parts.push(
      verdict === 'NONE'
        ? 'sem auditoria'
        : `auditoria ${verdict}${card.summary.issueCount > 0 ? ` (${card.summary.issueCount} avisos)` : ''}`,
    );
    return parts.join(' · ');
  }
  if (card.summary.kind === 'creative_round') {
    const round = card.summary;
    const parts: string[] = [];
    if (round.concepts !== null) parts.push(`${round.concepts.length} conceitos`);
    parts.push(`${round.videos} vídeos`, `até ${formatUsd(round.worstCaseCents)} no pior caso`);
    parts.push(
      round.verdict === 'NONE'
        ? 'sem auditoria'
        : `auditoria ${round.verdict}${round.issueCount > 0 ? ` (${round.issueCount} avisos)` : ''}`,
    );
    return parts.join(' · ');
  }
  if (card.summary.kind === 'asset_set') {
    return card.summary.assets === null
      ? 'as imagens não puderam ser lidas'
      : `${card.summary.assets.length} imagens geradas por IA · de fotos reais do produto`;
  }
  if (card.summary.kind === 'agent_revision') {
    const r = card.summary;
    const scope =
      r.scope === 'product'
        ? 'este produto'
        : r.scope === 'category'
          ? `a categoria ${r.scopeRef ?? ''}`
          : r.scope === 'all'
            ? 'todos os agentes'
            : `todo o ${r.agent}`;
    return `${r.agent} · vale para ${scope} · ${r.changes.length} ${r.changes.length === 1 ? 'trecho' : 'trechos'}`;
  }
  if (card.summary.kind === 'agent_proposal') {
    return `${card.summary.agentName} (${card.summary.agent}) · ${oneLine(card.summary.title, 120)}`;
  }
  if (card.summary.kind === 'competitor_set') {
    return card.summary.competitors === null
      ? 'a lista não pôde ser lida'
      : `${card.summary.competitors.length} concorrentes listados · nenhuma página lida ainda`;
  }
  if (card.summary.kind === 'outcome') {
    return `${card.summary.agent} parou em ${card.summary.outcome} · ${oneLine(card.summary.message, 200)}`;
  }
  return null;
}

/** O que falta, um item por linha (texto de agente: cortado e em linha única, INV-004); aprovar pede a repetição da execução. */
function outcomeLines(card: ApprovalCard): string[] {
  if (card.summary.kind !== 'outcome') return [];
  const lines = card.summary.missing.slice(0, 8).map((m, i) => `${i + 1}. ${oneLine(m, 120)}`);
  return [...lines, 'Aprovar = já resolvi, rode de novo · Rejeitar = deixar parado.'];
}

/** Uma linha por concorrente listado (nome e endereço são DADO de fora: cortados e em linha única, INV-004). Aprovar pelo WhatsApp vale para todos; escolher alguns é no Jarvis. */
function competitorLines(card: ApprovalCard): string[] {
  if (card.summary.kind !== 'competitor_set' || card.summary.competitors === null) return [];
  const lines = card.summary.competitors.map((c, i) => {
    const days = c.daysRunning === null ? '' : ` · anuncia há ${c.daysRunning} dias`;
    return `${i + 1}. ${oneLine(c.name, 50)} · ${oneLine(c.platform, 20)}${days}`;
  });
  return [...lines, 'Aprovar aqui libera todos; para escolher alguns, use o Jarvis.'];
}

/** Uma linha por imagem (o propósito é DADO de agente: cortado e em linha única, INV-004). Aprovar pelo WhatsApp libera todas; escolher algumas é no Jarvis. */
function assetLines(card: ApprovalCard): string[] {
  if (card.summary.kind !== 'asset_set' || card.summary.assets === null) return [];
  const lines = card.summary.assets.map(
    (a, i) => `${i + 1}. ${a.slot} · ${oneLine(a.purpose, 70)} · ${a.width}×${a.height}`,
  );
  return [...lines, 'Aprovar aqui libera todas; para ver as imagens e escolher, use o Jarvis.'];
}

/** Uma linha por conceito da rodada (o que a A6 escreveu é DADO: cortado e em linha única, INV-004); os roteiros inteiros ficam no Jarvis. */
function conceptLines(card: ApprovalCard): string[] {
  if (card.summary.kind !== 'creative_round' || card.summary.concepts === null) return [];
  const lines = card.summary.concepts.map(
    (c) =>
      `• ${c.id}: ${oneLine(c.angle, 70)} · ${oneLine(c.format, 40)} · ${oneLine(c.persona, 40)}`,
  );
  return [...lines, 'Os roteiros e os 3 ganchos de cada conceito estão no Jarvis.'];
}

export interface CardTextContext {
  /** O fuso do dono (`TZ_OPERATOR`). */
  timeZone: string;
  now: Date;
  /** Quanto "adiar" empurra o prazo (`APPROVAL_DEFER_HOURS`). */
  deferHours: number;
  /** Acima deste valor em risco (centavos) aprovar exige a passkey, então não se aprova pelo WhatsApp (`APPROVAL_STRONG_ABOVE_CENTS`). */
  strongAboveCents: number;
}

/**
 * O cartão de decisão (Anexo E). Aberto: pergunta e as respostas numeradas. Já decidido, vencido ou anulado: o estado dele, sem
 * respostas (responder um cartão fechado só geraria "já foi decidido").
 */
export function formatCard(card: ApprovalCard, ctx: CardTextContext): string {
  const lines = [`DECISÃO #${card.shortCode} · ${actionLabel(card.actionType)}`];
  if (card.product) lines.push(`Produto: ${oneLine(card.product.title, 120)}`);
  const data = dataLine(card);
  if (data) lines.push(`Dados: ${data}`);
  lines.push(
    ...conceptLines(card),
    ...competitorLines(card),
    ...assetLines(card),
    ...outcomeLines(card),
  );
  lines.push(`Recomendação: ${oneLine(card.rationale, 300)}`);
  const money = card.moneyAtRiskCents > 0 ? ` · ${formatUsd(card.moneyAtRiskCents)} em risco` : '';
  lines.push(`Risco: ${riskLabel(card.risk)}${money}`);

  if (card.status !== 'awaiting_approval') {
    lines.push(`Situação: ${describeOutcome(card)}`);
    return fitMessage(lines.join('\n'));
  }

  const expires = new Date(card.expiresAt);
  lines.push(
    `Prazo: responda até ${formatWhen(expires, ctx.timeZone, ctx.now)}; sem resposta, nada muda`,
  );
  // "Aprender isto?" (M11; ADR-049 §3): Sim, Não ou Ajustar (dizendo o que mudar). Pelo WhatsApp vale a resposta registrada, sem passkey.
  if (card.summary.kind === 'agent_revision') {
    if (card.summary.rule) lines.push(`Lição: ${oneLine(card.summary.rule, 300)}`);
    lines.push(
      `${REVISION_QUESTION[card.summary.revisionKind]} 1 Sim · 2 Não · 3 Ajustar (escreva AJUSTAR ${card.shortCode} <o que mudar>)`,
    );
    return fitMessage(lines.join('\n'));
  }
  const answers: string[] = [];
  if (card.strongRequired) {
    lines.push(
      `Valor em risco acima de ${formatUsd(ctx.strongAboveCents)}: para aprovar, use o Jarvis (passkey).`,
    );
  } else {
    answers.push('1 Aprovar');
  }
  // "Aprovar ou Ajustar" (M12; ADR-055 §2): numa entrega, o 2 é Ajustar (o agente refaz), não Rejeitar.
  if (cardOffersAdjust(card.actionType)) {
    answers.push(`2 Ajustar (escreva AJUSTAR ${card.shortCode} <o que mudar>)`);
  } else {
    answers.push('2 Rejeitar');
  }
  if (card.defersLeft > 0) answers.push(`3 Adiar ${ctx.deferHours} h`);
  lines.push(answers.join(' · '));
  return fitMessage(lines.join('\n'));
}

/** O que o Alfred entende (a mesma tabela do §10.4). */
export const HELP_TEXT = [
  'Comandos que eu entendo:',
  '1 · 2 · 3 — aprovar, rejeitar ou adiar o cartão (responda citando o cartão, ou escreva "1 214")',
  'CARTAO 214 — reenvia o cartão',
  'STATUS — como está a operação',
  'CUSTOS — custo de IA de hoje e do mês',
  'PRODUTO <link> <notas> — envia um produto novo',
  'FALHA 214 <o que está errado> — reporta a falha da entrega do cartão; o agente refaz',
  'AJUSTAR 214 <o que mudar> — numa entrega (página, rodada, plano): o agente refaz; numa lição: o Instrutor propõe outra',
  'SEM ESCALA · PAUSAR ANUNCIOS · PARAR — kill switch nos níveis 1, 2 e 3',
  'RETOMAR — voltar de um kill switch é no Jarvis',
].join('\n');
