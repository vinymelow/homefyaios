/**
 * Os textos das Decisões (§13.3) para o dono, em português do Brasil. A regra de quem decide o quê é da Alfred (o motor de
 * políticas, §9); aqui só se traduz para a tela o que o cartão traz: a ação, o risco, o estado da proposta, as condições que
 * falharam e os números que a política usou.
 */
import type {
  ApprovalCard,
  PolicyFactValue,
  PolicyFailedCondition,
  ProposalStatus,
  Risk,
} from '@homefy/contracts';
import { ApiError, errorMessage } from './api';
import { formatCents, formatMicroUsd } from './format';
import { labelOf } from './lookup';

const ACTION_LABEL: Record<string, string> = {
  'shopify.publish_page': 'Publicar a página do produto',
  'shopify.update_description': 'Atualizar a descrição do produto',
  'shopify.revert_page': 'Reverter a publicação da página',
  // ADR-059: o produto ainda não existe na loja; o título dele vem no cartão.
  'shopify.create_draft_product':
    'Criar o rascunho do produto na loja (não fica visível para clientes)',
  'video.generate': 'Gerar um vídeo de criativo',
  'creatives.approve_round': 'Aprovar a rodada de criativos',
  'research.approve_competitors': 'Escolher os concorrentes a seguir',
  'page.approve_assets': 'Escolher as imagens da página',
  'image.generate': 'Gerar uma imagem da página',
  'agent.apply_revision': 'Aprender isto?',
  'agent.owner_decision': 'Decidir o que um agente seu propôs',
  'product.resolve_outcome': 'Resolver o que travou o produto',
  'product.define_test_cutoff': 'Definir o corte do teste',
  'retention.send_reply': 'Responder à dúvida pré-venda',
  'retention.klaviyo_draft': 'Criar rascunho no Klaviyo',
  'social.link_post': 'Ligar o post ao produto (quem comentar recebe o link na DM)',
  'social.unlink_post': 'Desligar o post (as DMs dele param)',
};

/** O que a ação faz, na voz do cartão. Ação que o Jarvis ainda não conhece aparece pelo nome técnico, nunca escondida. */
export const actionLabel = (type: string): string => labelOf(ACTION_LABEL, type);

export const RISK_LABEL: Record<Risk, string> = {
  low: 'Risco baixo',
  medium: 'Risco médio',
  high: 'Risco alto',
};

/** O estado do cartão (o da proposta): o que aconteceu com ele ou o que falta acontecer. */
export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  pending_policy: 'Em avaliação pela política',
  allowed: 'Liberada pela política',
  awaiting_approval: 'Espera por você',
  approved: 'Aprovada: espera a execução',
  denied: 'Negada pela política',
  rejected: 'Rejeitada por você',
  expired: 'Venceu sem resposta: nada foi feito',
  executing: 'Executando',
  executed: 'Executada',
  failed: 'A execução falhou',
  rolled_back: 'Revertida',
};

/**
 * Ações cujo efeito é a própria aprovação (ADR-043): aprovar já é o fim, não há executor a esperar. É o mesmo conjunto de
 * `APPROVAL_ONLY_ACTIONS` do contrato de propostas (um teste confere); fica aqui para o Jarvis não carregar os schemas dele.
 */
const APPROVAL_ONLY: ReadonlySet<string> = new Set([
  'creatives.approve_round',
  'research.approve_competitors',
  'page.approve_assets',
  'agent.apply_revision',
  'agent.owner_decision',
  'product.resolve_outcome',
  'product.define_test_cutoff',
]);
export const isApprovalOnly = (actionType: string): boolean => APPROVAL_ONLY.has(actionType);

/**
 * "Aprovar ou Ajustar" (M12; ADR-055 §2): as entregas que o dono aprova ou AJUSTA, nunca rejeita. "Rejeitar" fica só para a escolha de produto
 * (porta 1) e para dinheiro (ativar anúncio, orçamento). É o mesmo `ADJUST_DELIVERY_ACTIONS` do contrato (um teste confere); fica aqui para o
 * Jarvis não carregar os schemas de proposta.
 */
const ADJUST_DELIVERY: ReadonlySet<string> = new Set([
  'shopify.publish_page',
  'shopify.update_description',
  'shopify.create_draft_product',
  'creatives.approve_round',
  'ads.create_paused',
]);
export const cardOffersAdjust = (actionType: string): boolean => ADJUST_DELIVERY.has(actionType);

/** O id do artefato da entrega que o "Ajustar" reporta (a página ou o brief da rodada); `null` quando o cartão não tem uma visível na tela. */
export function adjustDeliveryId(summary: ApprovalCard['summary']): string | null {
  if (summary.kind === 'publish_page') return summary.htmlArtifactId;
  if (summary.kind === 'creative_round') return summary.briefArtifactId;
  return null;
}

/** O estado do cartão para o dono: "aprovada" de uma ação só de aprovação é "liberada", não "espera a execução". */
export function proposalStatusLabel(card: Pick<ApprovalCard, 'status' | 'actionType'>): string {
  if (card.status === 'approved' && isApprovalOnly(card.actionType))
    return card.actionType === 'research.approve_competitors'
      ? 'Aprovada: os concorrentes estão liberados'
      : card.actionType === 'page.approve_assets'
        ? 'Aprovada: as imagens estão liberadas'
        : card.actionType === 'agent.apply_revision'
          ? 'Aprovada: a mudança foi aplicada'
          : card.actionType === 'agent.owner_decision'
            ? 'Aprovada: a sua decisão ficou registrada'
            : card.actionType === 'product.resolve_outcome'
              ? 'Aprovada: a execução vai rodar de novo'
              : card.actionType === 'product.define_test_cutoff'
                ? 'Reconhecida: defina o corte em Ajustes'
                : 'Aprovada: a rodada está liberada';
  return PROPOSAL_STATUS_LABEL[card.status];
}

/** Os erros da escolha de concorrentes (a Alfred recusa `selection` que não bate com o cartão): frase curta para o dono. */
const SELECTION_ERROR_CODES: ReadonlySet<string> = new Set([
  'approval.selection_invalid',
  'approval.selection_not_allowed',
]);
export const SELECTION_ERROR_TEXT = 'A escolha não bate com a lista do cartão. Atualize a página.';

/** A frase para o erro de uma resposta: a da escolha de concorrentes é nossa; o resto segue `errorMessage`. */
export const decisionErrorMessage = (error: unknown): string =>
  error instanceof ApiError && SELECTION_ERROR_CODES.has(error.code)
    ? SELECTION_ERROR_TEXT
    : errorMessage(error);

/** Cartão que ainda espera o dono (o único que aceita resposta). */
export const isOpen = (card: Pick<ApprovalCard, 'status'>): boolean =>
  card.status === 'awaiting_approval';

/** Os fatos que a política compara, com nome para gente (a chave técnica fica como dica). */
const FACT_LABEL: Record<string, string> = {
  'account.ai_spend_after_cents': 'Gasto de IA e vídeo do dia, com este vídeo',
  'audit.verdict': 'Veredicto do Auditor',
  'audit.issue_count': 'Problemas apontados pelo Auditor',
  'audit.blocking_issue_count': 'Problemas que bloqueiam',
  'audit.claims_ok': 'Toda frase tem um fato que a sustenta',
  'audit.html_valid': 'HTML dentro da lista permitida',
  'audit.html_bytes': 'Tamanho do HTML',
  'audit.legal_review_suggested': 'Revisão jurídica sugerida',
  'creative.audit_passed': 'O Auditor aprovou o roteiro (PASS)',
  'creative.ai_disclosure_ok': 'Divulgação de IA no vídeo, quando há pessoa ou voz de IA',
  'creative.provider_ok': 'Provedor com licença comercial confirmada e duração aceita',
  'product.ai_cost_after_micros': 'Custo de IA e vídeo do produto, com este vídeo',
  'product.regulated': 'Produto com restrição (regulado)',
  'product.page_matches_shopify': 'Preço e variantes batem com a Shopify',
  'product.has_unit_cost': 'Custo unitário informado',
  'product.in_store': 'Produto já existe na loja',
  'product.stage': 'Estágio do produto',
  'proposal.action_type': 'Tipo de ação',
  'proposal.money_at_risk_cents': 'Dinheiro em risco',
  'proposal.risk': 'Risco da proposta',
  'revision.pending': 'A revisão ainda espera a sua decisão',
  'regression.case_id': 'Caso de teste que voltaria a falhar',
  'regression.own': 'O caso é o da própria lição',
};

export const factLabel = (key: string): string => labelOf(FACT_LABEL, key);

const OP_LABEL = {
  eq: 'tem de ser',
  neq: 'não pode ser',
  lt: 'tem de ser menor que',
  lte: 'tem de ser no máximo',
  gt: 'tem de ser maior que',
  gte: 'tem de ser no mínimo',
  in: 'tem de ser um destes:',
} as const satisfies Record<PolicyFailedCondition['op'], string>;

const VERDICT_LABEL: Record<string, string> = {
  PASS: 'aprovado (PASS)',
  REWORK: 'refazer (REWORK)',
  BLOCK: 'vetado (BLOCK)',
  NONE: 'nenhum',
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  // Uma casa decimal, com vírgula, só com inteiros: 61440 → "60,0 KB".
  const tenths = Math.round((bytes * 10) / 1024);
  return `${Math.trunc(tenths / 10)},${tenths % 10} KB`;
}

/** Um valor de fato como o dono lê: `null` é "sem dado" (a política trata a falta de dado como "não vale", INV-011). */
export function formatFactValue(key: string, value: PolicyFactValue): string {
  if (value === null) return 'sem dado';
  if (typeof value === 'boolean') return value ? 'sim' : 'não';
  if (typeof value === 'number') {
    if (key.endsWith('_cents')) return formatCents(value);
    if (key.endsWith('_micros')) return formatMicroUsd(value);
    if (key === 'audit.html_bytes') return formatBytes(value);
    return String(value);
  }
  if (key === 'audit.verdict') return labelOf(VERDICT_LABEL, value);
  return value;
}

/** "Preço e variantes batem com a Shopify: tem de ser sim; a política viu sem dado." */
export function describeCondition(condition: PolicyFailedCondition): {
  label: string;
  expected: string;
  observed: string;
} {
  const { fact, op, expected, observed } = condition;
  const wanted = Array.isArray(expected)
    ? expected.map((v) => formatFactValue(fact, v)).join(', ')
    : formatFactValue(fact, expected);
  return {
    label: factLabel(fact),
    expected: `${OP_LABEL[op]} ${wanted}`,
    observed: formatFactValue(fact, observed),
  };
}

/** Valor em risco do cartão em texto (US$ 0,00 quando não há dinheiro envolvido). */
export const formatRisk = (card: Pick<ApprovalCard, 'moneyAtRiskCents'>): string =>
  formatCents(card.moneyAtRiskCents);

export const DECISION_LABEL = {
  approve: 'Aprovada',
  reject: 'Rejeitada',
  defer: 'Adiada',
} as const;

export const VIA_LABEL = { whatsapp: 'WhatsApp', jarvis: 'Jarvis', voice: 'voz' } as const;

/** O veredicto do Auditor sobre o HTML da proposta (`NONE`: nenhum veredicto guardado para esta versão). */
export const AUDIT_VERDICT_LABEL = {
  PASS: 'Aprovado (PASS)',
  REWORK: 'Refazer (REWORK)',
  BLOCK: 'Vetado (BLOCK)',
  NONE: 'Sem veredicto',
} as const;

/** Os tipos de gancho da ficha do A6, como o dono os lê no cartão da rodada. */
export const HOOK_TYPE_LABEL: Record<string, string> = {
  question: 'Pergunta',
  bold_statement: 'Afirmação ousada',
  visual_surprise: 'Surpresa visual',
  persona_callout: 'Chamada à pessoa',
  before_after: 'Antes e depois',
};

/** Como o vídeo de cada conceito é feito (`production_mode` do brief). */
export const PRODUCTION_MODE_LABEL: Record<string, string> = {
  REAL_UGC: 'Criador de verdade (o Alfred não gera este vídeo)',
  AI_PRESENTER_DEMO: 'Apresentador de IA, com a divulgação de IA',
  PRODUCT_DEMO: 'Demonstração do produto',
};

/** O formato do anúncio do concorrente (`adFormat` do cartão de concorrentes). */
export const AD_FORMAT_LABEL: Record<string, string> = {
  image: 'imagem',
  video: 'vídeo',
  unknown: 'não sei',
};

/**
 * O endereço de um concorrente para a tela. O texto é o endereço como veio (dado de fora, INV-004); só vira link o que lê como
 * http ou https e não leva usuário nem senha: o resto (`javascript:`, `data:`, texto solto) fica só texto. `host` é o que se mostra
 * quando há link.
 */
export function competitorLink(url: string): { href: string; host: string } | null {
  try {
    const parsed = new URL(url.trim());
    const web = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    if (!web || parsed.host === '' || parsed.username !== '' || parsed.password !== '') return null;
    return { href: parsed.href, host: parsed.host };
  } catch {
    return null;
  }
}

/** `3` → "anuncia há 3 dias"; `1` → "anuncia há 1 dia". */
export const daysRunningText = (days: number): string =>
  `anuncia há ${days} ${days === 1 ? 'dia' : 'dias'}`;

/** O resultado terminal que virou cartão (M12; ADR-054 ponto 6), como o dono o lê. */
export const OUTCOME_LABEL: Record<string, string> = {
  ASK_OWNER: 'O analista pede a sua decisão',
  NEEDS_DATA: 'Falta um dado que só você dá',
  KIT_ONLY: 'Só vale em kit',
  THIN_FACTS: 'Faltam fatos verificados',
};
