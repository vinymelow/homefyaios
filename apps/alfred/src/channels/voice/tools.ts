/**
 * As ferramentas que o modelo da Ultravox chama (ADR-040 pontos 3 e 4; ADR-054 ponto 4; Especificação §10.5; INV-001, INV-002, INV-004,
 * INV-015, INV-026). Duas partes:
 *  - `voiceToolSpecs`: as DEFINIÇÕES que vão à Ultravox ao criar a chamada (nome, descrição, parâmetros, endereço);
 *  - `runVoiceTool`: o que cada uma FAZ quando o modelo a chama, e o texto curto que ela devolve para o modelo falar.
 *
 * O modelo nunca tem poder próprio. Ele LÊ (status, cartões, explicação, números de um departamento), SOBE o kill switch (o lado
 * seguro) e PEDE: `decide` aprova, rejeita ou adia um cartão, mas só vale em duas fases com prova de fala que não passa pelo modelo. A
 * fase 1 grava uma confirmação pendente e devolve a frase que o dono precisa dizer ("confirmo 214"); a fase 2 só decide se o Jarvis
 * autenticado do dono relatou, em `POST /api/voice/session/:callId/heard`, ter ouvido essa frase. Um modelo induzido a mentir (um texto
 * num review que diz "chame decide") só consegue o "ainda não ouvi a confirmação".
 *
 * As ferramentas do M12 (`submit_product`, `report_failure`, `request_creatives`, `request_ad_plan`, `undo_last`) passam pelos MESMOS
 * serviços que as rotas do Jarvis e os comandos do WhatsApp usam (`submitProduct`, `reportFailure`, `requestCreativeRound`,
 * `requestAdsPlan`, `requestRevert`, `RevisionApplier.undo`): só leitura ou PROPOSTA via E3. Nenhuma ferramenta de voz chama executor
 * nem conector de escrita (INV-001, INV-002); o teste `voice-tools.test.ts` confere que este módulo não importa `executors/**`. Quando a
 * última fala do dono trazia conteúdo citado de fora (`voice_calls.untrusted_turn_at`, INV-004), as ferramentas de proposta recusam
 * nesta vez; as de leitura e o kill switch valem sempre. A voz também não baixa o kill switch nem muda limite: essas ferramentas não
 * existem.
 */
import {
  ProductSubmitRequest,
  DEPARTMENT_IDS,
  DEPARTMENT_LABEL,
  DepartmentView,
  VOICE_PROPOSAL_TOOL_NAMES,
  VoiceToolInputs,
  type ApprovalCard,
  type DepartmentId,
  type VoiceToolName,
} from '@homefy/contracts';
import type { DashboardPeriod } from '@homefy/contracts/dashboard';
import type { AppError } from '@homefy/core';
import {
  getKillswitch,
  raiseKillswitch,
  withTransaction,
  type Pool,
  type PoolClient,
  type Queryable,
} from '@homefy/db';
import type { ZodError } from 'zod';
import { requestAdsPlan } from '../../ads/request';
import type { VoiceToolSpec } from '../../connectors/ultravox/call-request';
import { requestCreativeRound } from '../../creatives/request';
import type { RevisionApplier } from '../../learning/apply';
import { reportFailure } from '../../learning/feedback';
import { readDashboard } from '../../insights/dashboard';
import { deliveriesOfProposal } from '../../learning/proposal-delivery';
import type { RedoDeps } from '../../learning/redo';
import { getApprovalCard } from '../../policy/cards';
import type { PolicyEngine } from '../../policy/engine';
import { requestRevert } from '../../products/actions';
import { submitProduct } from '../../products/submit';
import { gatherBriefing } from '../briefing';
import { attempt } from '../commands';
import { afterApproval, describeOutcome, oneLine } from '../format';
import type { ChannelLimits } from '../limits';
import { killswitchLabel } from '../summaries';
import { confirmationPhrase, undoPhrase, type VoiceDecision } from './phrase';
import { asData, spokenCard, spokenCards, spokenDollars, spokenStatus } from './speak';
import {
  findCatalogProduct,
  readCatalogSummary,
  spokenCatalog,
  spokenCatalogProduct,
  spokenNumbers,
} from './store';

// --- As definições (o que a Ultravox recebe) -------------------------------------------------------------------------

interface ToolDefinition {
  description: string;
  parameters: VoiceToolSpec['parameters'];
}

const CODE_PARAMETER = {
  name: 'code',
  description: 'The decision card code, digits only (for example 214).',
  required: true,
  schema: { type: 'integer', minimum: 1 },
} as const;

const PRODUCT_PARAMETER = {
  name: 'product',
  description:
    'The product, as the owner named it: part of its title (for example "luminária") or its id. It must match exactly one product.',
  required: true,
  schema: { type: 'string', minLength: 2, maxLength: 120 },
} as const;

const DEPARTMENT_PARAMETER = {
  name: 'department',
  description:
    'One of: research (pesquisa), generate_1 (ativos da página), page_builder (página), generate_2 (criativos de anúncio), ads_test (teste de anúncios), ads_scale (escala), retention (retenção).',
  required: true,
  schema: { type: 'string', enum: [...DEPARTMENT_IDS] },
} as const;

export const VOICE_TOOL_DEFINITIONS: Record<VoiceToolName, ToolDefinition> = {
  get_status: {
    description:
      'Read the summary of the operation: kill switch, open decision cards, failures, AI cost today. Use it for "como estamos?".',
    parameters: [],
  },
  list_pending_decisions: {
    description:
      'List the open decision cards waiting for the owner: code, what it is, and the deadline.',
    parameters: [],
  },
  explain: {
    description:
      'Explain why one decision card exists: what it does, the risk, the money at risk, the policy answer and who proposed it.',
    parameters: [CODE_PARAMETER],
  },
  decide: {
    description:
      'Record the owner decision on ONE card, in two phases. Phase 1: call it with the card code and the decision; it answers with the exact phrase the owner must say aloud. Tell the owner the phrase and wait. Phase 2: only after the owner said the phrase, call it again with the same arguments. If it answers that the confirmation was not heard, ask the owner to say the phrase again.',
    parameters: [
      CODE_PARAMETER,
      {
        name: 'decision',
        description: 'approve, reject or defer (postpone).',
        required: true,
        schema: { type: 'string', enum: ['approve', 'reject', 'defer'] },
      },
    ],
  },
  engage_killswitch: {
    description:
      'Raise the kill switch right away: 1 = no scaling, 2 = ads paused, 3 = everything frozen. It can only go up; lowering it is done by the owner in Jarvis with a passkey.',
    parameters: [
      {
        name: 'level',
        description: '1, 2 or 3.',
        required: true,
        schema: { type: 'integer', enum: [1, 2, 3] },
      },
      {
        name: 'reason',
        description: 'Why, in a few words (optional).',
        required: false,
        schema: { type: 'string', maxLength: 200 },
      },
    ],
  },
  submit_product: {
    description:
      'Send a supplier product link to the analysis pipeline (the same as "Novo produto" in Jarvis). Only http(s) links. Nothing is published: the agents analyse it and a decision card comes later.',
    parameters: [
      {
        name: 'url',
        description: 'The supplier product page, starting with http:// or https://.',
        required: true,
        schema: { type: 'string', maxLength: 2000 },
      },
      {
        name: 'notes',
        description: 'What the owner said about the product (cost, shipping, why). Optional.',
        required: false,
        schema: { type: 'string', maxLength: 2000 },
      },
    ],
  },
  report_failure: {
    description:
      'Adjust or report the delivery behind a decision card (the page, the brief, the plan, the video), in the owner words ("ajustar o 214: …"). This is the "Ajustar" path: the owning agent redoes it; nothing is published.',
    parameters: [
      CODE_PARAMETER,
      {
        name: 'text',
        description: 'What is wrong, in the owner words.',
        required: true,
        schema: { type: 'string', minLength: 3, maxLength: 2000 },
      },
    ],
  },
  request_creatives: {
    description:
      'Ask for a round of ad videos (creatives) for a product. It only opens the request: the brief, the audit and the cost go through the normal cards.',
    parameters: [
      PRODUCT_PARAMETER,
      {
        name: 'note',
        description: 'A short note for the Creative Director (optional).',
        required: false,
        schema: { type: 'string', maxLength: 500 },
      },
    ],
  },
  request_ad_plan: {
    description:
      'Ask for the Meta ads test plan of a product. It only opens the request: nothing is created on Meta; the plan comes back as a card.',
    parameters: [
      PRODUCT_PARAMETER,
      {
        name: 'note',
        description: 'A short note for the Ads Strategist (optional).',
        required: false,
        schema: { type: 'string', maxLength: 500 },
      },
    ],
  },
  department_metrics: {
    description:
      'Read the numbers of one department (3 or 4 figures with their comparison) and how many cards wait for the owner there. Use it for "como está a pesquisa?", "e os anúncios?".',
    parameters: [DEPARTMENT_PARAMETER],
  },
  undo_last: {
    description:
      'Undo the last owner action that has a registered reversal (an applied agent lesson, or a published page). Two phases like decide: the first call answers with the phrase the owner must say; call it again after the owner said it. If the last action has no reversal, it says so and does nothing.',
    parameters: [],
  },
  store_catalog: {
    description:
      'Read the store catalog mirrored from Shopify: how many products are active, in draft or archived, and the stock. With a product name, read that one product (status, price, stock per variant). Use it for "quantos produtos ativos temos?", "tem estoque do Curlify?".',
    parameters: [
      {
        name: 'product',
        description: 'A piece of the product name. Leave it out for the whole store.',
        required: false,
        schema: { type: 'string', maxLength: 120 },
      },
    ],
  },
  store_numbers: {
    description:
      'Read the store numbers of a period: paid orders, sales, refunds, average order, contribution margin, ad spend and system cost, and the best sellers. Use it for "quanto vendemos hoje?", "quanto gastamos em anúncio esta semana?".',
    parameters: [
      {
        name: 'period',
        description: 'today, 7d or 30d. Leave it out for today.',
        required: false,
        schema: { type: 'string', enum: ['today', '7d', '30d'] },
      },
    ],
  },
};

/** `show_card` é ferramenta de CLIENTE: o navegador do dono a executa (`registerToolImplementation`); não há rota no servidor. */
export const CLIENT_TOOL_SHOW_CARD: VoiceToolSpec = {
  name: 'show_card',
  description:
    'Show a decision card on the owner screen while you talk about it. Call it whenever you mention a card.',
  parameters: [CODE_PARAMETER],
  url: null,
};

/** `show_department` também é de CLIENTE: abre o departamento no System Control do dono (ADR-054 ponto 1). */
export const CLIENT_TOOL_SHOW_DEPARTMENT: VoiceToolSpec = {
  name: 'show_department',
  description:
    'Open one department on the owner screen (System Control) while you talk about it, for example when the owner says "mostra os anúncios".',
  parameters: [DEPARTMENT_PARAMETER],
  url: null,
};

/** As ferramentas de uma chamada: as de servidor, no endereço público do Alfred, e as duas de cliente. */
export function voiceToolSpecs(publicUrl: string): VoiceToolSpec[] {
  const base = publicUrl.replace(/\/+$/, '');
  const server = (Object.keys(VOICE_TOOL_DEFINITIONS) as VoiceToolName[]).map(
    (name): VoiceToolSpec => ({
      name,
      description: VOICE_TOOL_DEFINITIONS[name].description,
      parameters: VOICE_TOOL_DEFINITIONS[name].parameters,
      url: `${base}/voice/tools/${name}`,
    }),
  );
  return [...server, CLIENT_TOOL_SHOW_CARD, CLIENT_TOOL_SHOW_DEPARTMENT];
}

// --- O que cada ferramenta faz ----------------------------------------------------------------------------------------

/**
 * Quem lê um departamento para a voz: a MESMA leitura de `GET /api/departments/:id` (T-1202, `departments/view.ts`), com o contrato
 * `DepartmentView` (números já formatados, `value: null` = "sem dados", cartões abertos). `null`: o departamento não existe. Ausente
 * (testes de rota sem o motor): a voz responde "sem dados" para todos (INV-011), nunca um número inventado.
 */
export type VoiceDepartmentReader = (id: DepartmentId) => Promise<DepartmentView | null>;

export interface VoiceToolsDeps {
  /** Pool do papel `api_rw`. */
  pool: Pool;
  engine: PolicyEngine;
  limits: Pick<ChannelLimits, 'ownerTimeZone' | 'aiDailyCapCents' | 'cardWindows'>;
  /** Quanto tempo a fase 2 do `decide` (e do `undo_last`) espera a fala do dono (`VOICE_CONFIRM_SECONDS`). */
  confirmSeconds: number;
  /** Quanto "adiar" empurra o prazo (`APPROVAL_DEFER_HOURS`), para o texto. */
  deferHours: number;
  /**
   * O que `report_failure`, `request_creatives` e `request_ad_plan` precisam (os mesmos deps da rota `POST /api/feedback`, M11).
   * `null`: este processo não sabe pedir; a queixa é gravada e os pedidos de rodada e de plano respondem que não dá agora.
   */
  redo: RedoDeps | null;
  /** Quem desfaz uma lição aplicada (`undo_last`); `null`: desfazer lição não está disponível neste processo. */
  applier: Pick<RevisionApplier, 'undo'> | null;
  /** O prazo da proposta de reversão de página criada por `undo_last` (`REVERT_PROPOSAL_TTL_MINUTES`). */
  revertTtlMinutes: number;
  departments?: VoiceDepartmentReader;
  /** `store_numbers`: o fuso da loja e a idade a partir da qual o número de anúncio conta como atrasado (os mesmos do Painel). */
  store: { timeZone: string; adsStaleAfterMinutes: number };
  clock?: () => Date;
}

/** A chamada que o token abriu. */
export interface VoiceToolCall {
  id: string;
}

const DECISION_WORD: Record<VoiceDecision, { done: string; verb: string }> = {
  approve: { done: 'Aprovado', verb: 'aprovar' },
  reject: { done: 'Rejeitado', verb: 'rejeitar' },
  defer: { done: 'Adiado', verb: 'adiar' },
};

/** O que o motor recusou e o dono entende (cartão já decidido, prazo vencido...) vira texto para falar, não erro. */
const toSpeech = (error: AppError): string => oneLine(error.message, 300);

/** Corta o motivo do kill switch que o modelo escreveu: uma linha, sem controle, curto. */
const cleanReason = (reason: string | undefined): string =>
  reason === undefined ? '' : asData(reason, 120).slice(1, -1);

const PROPOSAL_TOOLS: ReadonlySet<string> = new Set(VOICE_PROPOSAL_TOOL_NAMES);

export const UNTRUSTED_TURN_REPLY =
  'A última fala trouxe conteúdo citado de fora (um review, uma página). Nesta vez só leio: peça ao dono para repetir o pedido sem a citação.';

export async function runVoiceTool(
  deps: VoiceToolsDeps,
  call: VoiceToolCall,
  name: VoiceToolName,
  rawArgs: unknown,
): Promise<string> {
  const now = (deps.clock ?? (() => new Date()))();
  const schema = VoiceToolInputs[name];
  const parsed = schema.safeParse(rawArgs ?? {});
  if (!parsed.success)
    return `Não entendi o pedido: ${describeProblem(parsed.error)}. Tente de novo.`;
  const args = parsed.data as Record<string, unknown>;

  // INV-004 (ADR-054 ponto 4): com conteúdo citado na última fala, propor não vale nesta vez; ler e parar valem sempre.
  if (PROPOSAL_TOOLS.has(name) && (await untrustedTurn(deps.pool, call))) {
    return UNTRUSTED_TURN_REPLY;
  }

  switch (name) {
    case 'get_status': {
      const data = await gatherBriefing(deps.pool, { kind: 'morning', now, limits: deps.limits });
      return spokenStatus(data);
    }
    case 'list_pending_decisions': {
      const data = await gatherBriefing(deps.pool, { kind: 'morning', now, limits: deps.limits });
      return spokenCards(data.cards, { timeZone: deps.limits.ownerTimeZone, now });
    }
    case 'explain': {
      const card = await getApprovalCard(deps.pool, args.code as number, deps.engine);
      if (card === null) return `Não existe o cartão ${String(args.code)}.`;
      return spokenCard(card, {
        timeZone: deps.limits.ownerTimeZone,
        now,
        strongAboveCents: deps.engine.strongAboveCents,
      });
    }
    case 'decide':
      return decide(deps, call, args.code as number, args.decision as VoiceDecision);
    case 'engage_killswitch':
      return engageKillswitch(deps, args.level as 1 | 2 | 3, args.reason as string | undefined);
    case 'submit_product':
      return submitProductTool(deps, args.url as string, args.notes as string | undefined);
    case 'report_failure':
      return reportFailureTool(deps, args.code as number, args.text as string);
    case 'request_creatives':
      return requestCreativesTool(deps, args.product as string, args.note as string | undefined);
    case 'request_ad_plan':
      return requestAdPlanTool(deps, args.product as string, args.note as string | undefined);
    case 'department_metrics':
      return departmentMetrics(deps, args.department as DepartmentId);
    case 'undo_last':
      return undoLast(deps, call);
    case 'store_catalog': {
      const ref = args.product as string | undefined;
      if (ref === undefined) return spokenCatalog(await readCatalogSummary(deps.pool), now);
      return spokenCatalogProduct(ref, await findCatalogProduct(deps.pool, ref));
    }
    case 'store_numbers':
      return spokenNumbers(
        await readDashboard(deps.pool, {
          period: args.period as DashboardPeriod,
          now,
          storeTimeZone: deps.store.timeZone,
          staleAfterMinutes: deps.store.adsStaleAfterMinutes,
        }),
      );
  }
}

async function untrustedTurn(db: Queryable, call: VoiceToolCall): Promise<boolean> {
  const { rows } = await db.query<{ untrusted: boolean }>(
    'SELECT untrusted_turn_at IS NOT NULL AS untrusted FROM voice_calls WHERE id = $1',
    [call.id],
  );
  return rows[0]?.untrusted ?? false;
}

function describeProblem(error: ZodError): string {
  const issue = error.issues[0];
  const where = issue?.path.join('.') ?? '';
  return where === '' ? 'faltou algum dado' : `o campo ${where} está faltando ou inválido`;
}

async function engageKillswitch(
  deps: VoiceToolsDeps,
  level: 1 | 2 | 3,
  reason: string | undefined,
): Promise<string> {
  const detail = cleanReason(reason);
  const result = await withTransaction(deps.pool, async (tx) => {
    const current = await getKillswitch(tx);
    if (level <= current.level) return { changed: false as const, level: current.level };
    const raised = await raiseKillswitch(tx, {
      level,
      reason: detail === '' ? 'pedido do dono por voz' : `pedido do dono por voz: ${detail}`,
      actor: 'operator',
    });
    return { changed: raised.changed, level: raised.to };
  });
  if (!result.changed) {
    return `O kill switch já está no nível ${result.level}, ${killswitchLabel(result.level)}. Nada mudou.`;
  }
  return `Kill switch no nível ${result.level}: ${killswitchLabel(result.level)}. Só o dono baixa, no Jarvis, com passkey.`;
}

const tagOf = (code: number, card: ApprovalCard): string =>
  card.product === null ? `o cartão ${code}` : `o cartão ${code} ${asData(card.product.title, 60)}`;

/**
 * `decide`, em duas fases (ADR-040 ponto 4). Tudo numa transação sob uma trava por chamada: duas chamadas simultâneas do modelo
 * não criam duas confirmações nem consomem a mesma duas vezes. O relógio é o do banco (`now()`), o mesmo das travas das tabelas.
 */
async function decide(
  deps: VoiceToolsDeps,
  call: VoiceToolCall,
  code: number,
  decision: VoiceDecision,
): Promise<string> {
  const word = DECISION_WORD[decision];
  return withTransaction(deps.pool, async (tx) => {
    await lockCall(tx, call);

    const card = await getApprovalCard(tx, code, deps.engine);
    if (card === null) return `Não existe o cartão ${code}.`;
    const tag = tagOf(code, card);
    if (card.status !== 'awaiting_approval') {
      return `${capitalize(tag)} já não está aberto: ${describeOutcome(card)}.`;
    }
    // Acima do valor que dispensa a passkey (`approval.passkey_above_usd`, ADR-054 ponto 5; a mesma regra do WhatsApp e do Jarvis), a voz
    // não aprova; rejeitar e adiar ela faz.
    if (decision === 'approve' && card.strongRequired) {
      return `${capitalize(tag)} passa de ${spokenDollars(deps.engine.strongAboveCents)} em risco. Para aprovar é preciso o Jarvis com passkey. Rejeitar e adiar dá para fazer por voz.`;
    }

    const pending = await pendingConfirmation(tx, call, code, decision);
    if (pending === undefined) {
      // Fase 1: guarda a confirmação e diz ao modelo a frase que o dono precisa dizer.
      const phrase = confirmationPhrase(decision, code);
      await insertConfirmation(tx, call, code, decision, phrase, deps.confirmSeconds);
      return `Para ${word.verb} ${tag}, peça ao dono para dizer em voz alta: «${phrase}». Ele tem ${deps.confirmSeconds} segundos. Depois que ele disser, chame decide de novo com os mesmos argumentos.`;
    }
    if (!pending.heard) {
      return `Ainda não ouvi a confirmação. Peça ao dono para dizer em voz alta: «${pending.phrase}».`;
    }

    // Fase 2: o dono foi ouvido dizendo a frase. A confirmação vale uma vez só, aconteça o que acontecer depois.
    await consumeConfirmation(tx, pending.id);
    const result = await attempt(tx, () =>
      deps.engine.decide(
        { shortCode: code, decision, note: 'por voz', via: 'voice', strong: false },
        tx,
      ),
    );
    if (!result.ok) return toSpeech(result.error);
    const decided = result.value;
    switch (decided.outcome) {
      case 'approved':
        return `Aprovado ${tag}. ${afterApproval(card.actionType, 'voice')}`;
      case 'rejected':
        return `Rejeitado ${tag}. Nada será feito.`;
      case 'deferred':
        return `Adiado ${tag} por ${deps.deferHours} horas.`;
      case 'voided':
        return `A política anulou a aprovação de ${tag}: ${oneLine(decided.reason ?? 'ela não permite mais', 200)}. Nada foi feito.`;
    }
  });
}

// --- A prova de fala, compartilhada por `decide` e `undo_last` (INV-026) ----------------------------------------------------------

type ConfirmationKind = VoiceDecision | 'undo';

interface PendingConfirmation {
  id: string;
  phrase: string;
  heard: boolean;
}

async function lockCall(tx: PoolClient, call: VoiceToolCall): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `voice:decide:${call.id}`,
  ]);
}

async function pendingConfirmation(
  tx: PoolClient,
  call: VoiceToolCall,
  code: number | null,
  kind: ConfirmationKind,
): Promise<PendingConfirmation | undefined> {
  const { rows } = await tx.query<PendingConfirmation>(
    `SELECT id, phrase, heard_at IS NOT NULL AS heard
       FROM voice_confirmations
      WHERE call_id = $1 AND ($2::integer IS NULL OR short_code = $2) AND decision = $3
        AND consumed_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1
        FOR UPDATE`,
    [call.id, code, kind],
  );
  return rows[0];
}

async function insertConfirmation(
  tx: PoolClient,
  call: VoiceToolCall,
  code: number,
  kind: ConfirmationKind,
  phrase: string,
  confirmSeconds: number,
): Promise<void> {
  await tx.query(
    `INSERT INTO voice_confirmations (id, call_id, short_code, decision, phrase, expires_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, now() + make_interval(secs => $5))`,
    [call.id, code, kind, phrase, confirmSeconds],
  );
}

async function consumeConfirmation(tx: PoolClient, id: string): Promise<void> {
  await tx.query('UPDATE voice_confirmations SET consumed_at = now() WHERE id = $1', [id]);
}

// --- M12: enviar produto, reportar falha, pedir rodada e plano (os mesmos serviços do Jarvis e do WhatsApp) -------------------------

async function submitProductTool(
  deps: VoiceToolsDeps,
  url: string,
  notes: string | undefined,
): Promise<string> {
  // Fornecedor = o domínio do link; mercado US; sem custo nem frete (o produto fica marcado, §13.2). Como no WhatsApp (G-91).
  let hostname: string;
  try {
    hostname = new URL(url).hostname.replace(/^www\./, '').slice(0, 80);
  } catch {
    return 'Esse link não serve para eu analisar. Preciso de um link http ou https.';
  }
  const parsed = ProductSubmitRequest.safeParse({
    sourceUrl: url,
    supplier: hostname,
    notes: notes ?? '',
  });
  if (!parsed.success)
    return 'Esse link não serve para eu analisar. Preciso de um link http ou https.';
  return withTransaction(deps.pool, async (tx) => {
    const result = await attempt(tx, () => submitProduct(tx, parsed.data));
    if (!result.ok) return toSpeech(result.error);
    const { title, missingUnitCost } = result.value;
    return (
      `Recebi o produto ${asData(title, 80)}. A análise já começou e o cartão chega quando houver o que decidir.` +
      (missingUnitCost
        ? ' Sem o custo unitário ele não entra em teste de anúncio: informe no Jarvis.'
        : '')
    );
  });
}

/** `FALHA <cartão> <texto>` falado (M11; ADR-049 §1): o mesmo serviço da rota `POST /api/feedback` e do WhatsApp, com `channel: 'voice'`. */
async function reportFailureTool(
  deps: VoiceToolsDeps,
  code: number,
  text: string,
): Promise<string> {
  return withTransaction(deps.pool, async (tx) => {
    const { rows } = await tx.query<{ action_type: string; payload: unknown }>(
      `SELECT p.action_type, p.payload
         FROM approvals a JOIN proposals p ON p.id = a.proposal_id WHERE a.short_code = $1`,
      [code],
    );
    const row = rows[0];
    if (!row) return `Não existe o cartão ${code}.`;
    const target = deliveriesOfProposal(row.action_type, row.payload)[0];
    if (!target) {
      return `O cartão ${code} não tem entrega de agente para reportar.${row.action_type === 'agent.apply_revision' ? ' Para mudar a lição, use o Ajustar no Jarvis.' : ''}`;
    }
    const result = await attempt(tx, () =>
      reportFailure(tx, { target, text, channel: 'voice' }, deps.redo),
    );
    if (!result.ok) return toSpeech(result.error);
    return `Anotado no cartão ${code}. ${oneLine(result.value.redo.detail, 300)}`;
  });
}

type ProductMatch = { ok: true; id: string; title: string } | { ok: false; reply: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O produto que o dono nomeou: pelo id, ou por um pedaço do título que case com UM produto só; senão a voz pergunta qual. */
async function resolveProduct(db: Queryable, ref: string): Promise<ProductMatch> {
  if (UUID.test(ref)) {
    const { rows } = await db.query<{ id: string; title: string }>(
      'SELECT id, title FROM products WHERE id = $1',
      [ref],
    );
    const row = rows[0];
    return row ? { ok: true, ...row } : { ok: false, reply: 'Não achei esse produto.' };
  }
  const needle = ref.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { rows } = await db.query<{ id: string; title: string }>(
    `SELECT id, title FROM products WHERE title ILIKE '%' || $1 || '%' ORDER BY updated_at DESC LIMIT 4`,
    [needle],
  );
  if (rows.length === 1) return { ok: true, ...(rows[0] as { id: string; title: string }) };
  if (rows.length === 0)
    return { ok: false, reply: `Não achei nenhum produto com ${asData(ref, 60)}.` };
  const names = rows
    .slice(0, 3)
    .map((r) => asData(r.title, 50))
    .join(', ');
  return {
    ok: false,
    reply: `Há mais de um produto com ${asData(ref, 60)}: ${names}. Qual deles?`,
  };
}

async function requestCreativesTool(
  deps: VoiceToolsDeps,
  ref: string,
  note: string | undefined,
): Promise<string> {
  if (deps.redo === null) return 'Pedir vídeos não está disponível neste ambiente.';
  const redo = deps.redo;
  return withTransaction(deps.pool, async (tx) => {
    const product = await resolveProduct(tx, ref);
    if (!product.ok) return product.reply;
    const result = await attempt(tx, () =>
      requestCreativeRound(tx, product.id, { providers: null, note: note ?? null }, redo),
    );
    if (!result.ok) return toSpeech(result.error);
    return `Pedi a rodada de vídeos de ${asData(product.title, 60)} com ${result.value.providers.join(' e ')}. O brief passa pela auditoria e a rodada vira um cartão para o dono.`;
  });
}

async function requestAdPlanTool(
  deps: VoiceToolsDeps,
  ref: string,
  note: string | undefined,
): Promise<string> {
  if (deps.redo === null) return 'Pedir o plano de anúncios não está disponível neste ambiente.';
  const redo = deps.redo;
  return withTransaction(deps.pool, async (tx) => {
    const product = await resolveProduct(tx, ref);
    if (!product.ok) return product.reply;
    const result = await attempt(tx, () =>
      requestAdsPlan(tx, product.id, note ?? null, {
        storeTimeZone: redo.storeTimeZone,
        clock: redo.clock,
      }),
    );
    if (!result.ok) return toSpeech(result.error);
    return `Pedi o plano de teste de anúncios de ${asData(product.title, 60)}. Nada é criado na Meta por este pedido: o plano volta como cartão.`;
  });
}

// --- M12: os números de um departamento (só leitura; "sem dados" quando falta, INV-011) ---------------------------------------------

async function departmentMetrics(deps: VoiceToolsDeps, id: DepartmentId): Promise<string> {
  const spoken = DEPARTMENT_LABEL[id].name;
  const raw = deps.departments ? await deps.departments(id) : null;
  const view = raw === null ? null : DepartmentView.safeParse(raw);
  if (view === null || !view.success) {
    return `${spoken}: ainda sem dados. Nenhum número para falar.`;
  }
  const { numbers, cards } = view.data;
  const figures =
    numbers.length === 0
      ? 'sem números ainda'
      : numbers
          .slice(0, 4)
          .map((n) => {
            const value = n.value === null ? 'sem dados' : asData(n.value, 40).slice(1, -1);
            const compare = n.compare
              ? `, ${asData(n.compare.delta, 30).slice(1, -1)} ${asData(n.compare.label, 40).slice(1, -1)}`
              : '';
            return `${asData(n.label, 50).slice(1, -1)}: ${value}${compare}`;
          })
          .join('. ');
  const waiting =
    cards.length === 0
      ? 'Nenhum cartão esperando o dono.'
      : `${cards.length} ${cards.length === 1 ? 'cartão espera' : 'cartões esperam'} o dono.`;
  return `${spoken}. ${figures}. ${waiting}`;
}

// --- M12: desfazer a última ação com reversão (duas fases com prova de fala; só caminhos que já existem) --------------------------

type UndoCandidate =
  | { kind: 'revision'; id: string; at: Date; agent: string }
  | { kind: 'page'; actionId: string; at: Date; productTitle: string }
  | { kind: 'no_reversal'; at: Date; actionType: string };

/** O que o dono fez por último que tenha reversão registrada: a lição aplicada (ADR-049 §4) ou a página publicada (G-65). */
async function lastUndoable(db: Queryable): Promise<UndoCandidate | null> {
  const revision = await db.query<{ id: string; decided_at: Date; agent: string }>(
    `SELECT r.id, d.decided_at, r.agent
       FROM agent_revision_decisions d JOIN agent_revisions r ON r.id = d.revision_id
      WHERE d.decision = 'applied'
        AND NOT EXISTS (
          SELECT 1 FROM agent_revisions u JOIN agent_revision_decisions ud ON ud.revision_id = u.id
           WHERE u.reverts_revision_id = r.id AND ud.decision = 'applied')
      ORDER BY d.decided_at DESC LIMIT 1`,
  );
  const action = await db.query<{
    id: string;
    finished_at: Date;
    action_type: string;
    title: string | null;
  }>(
    `SELECT a.id, a.finished_at, p.action_type, pr.title
       FROM actions a
       JOIN proposals p ON p.id = a.proposal_id
       LEFT JOIN products pr ON pr.id::text = p.target ->> 'productId'
      WHERE a.status = 'succeeded' AND a.finished_at IS NOT NULL
      ORDER BY a.finished_at DESC LIMIT 1`,
  );
  const candidates: UndoCandidate[] = [];
  const r = revision.rows[0];
  if (r) candidates.push({ kind: 'revision', id: r.id, at: r.decided_at, agent: r.agent });
  const a = action.rows[0];
  if (a) {
    if (
      a.action_type === 'shopify.publish_page' ||
      a.action_type === 'shopify.update_description'
    ) {
      candidates.push({
        kind: 'page',
        actionId: a.id,
        at: a.finished_at,
        productTitle: a.title ?? 'produto',
      });
    } else candidates.push({ kind: 'no_reversal', at: a.finished_at, actionType: a.action_type });
  }
  candidates.sort((x, y) => y.at.getTime() - x.at.getTime());
  return candidates[0] ?? null;
}

const describeUndo = (c: UndoCandidate): string =>
  c.kind === 'revision'
    ? `a última lição aplicada ao agente ${c.agent}`
    : c.kind === 'page'
      ? `a publicação da página de ${asData(c.productTitle, 60)}`
      : c.actionType;

/** Um número de três dígitos para a frase (nunca o código de um cartão: a frase do desfazer não se confunde com a de decidir). */
const undoCode = (): number => 100 + Math.floor(Math.random() * 900);

async function undoLast(deps: VoiceToolsDeps, call: VoiceToolCall): Promise<string> {
  return withTransaction(deps.pool, async (tx) => {
    await lockCall(tx, call);
    const candidate = await lastUndoable(tx);
    if (candidate === null) return 'Não há nada para desfazer.';
    if (candidate.kind === 'no_reversal') {
      // INV-006: nada é apagado sozinho; o que não tem reversão registrada não se desfaz por voz.
      return `A última ação foi ${candidate.actionType}, que não tem reversão automática. Nada foi feito. Para pausar ou ajustar, use o Jarvis.`;
    }
    if (candidate.kind === 'revision' && deps.applier === null) {
      return 'Desfazer uma lição não está disponível neste ambiente. Use o Jarvis.';
    }

    const pending = await pendingConfirmation(tx, call, null, 'undo');
    if (pending === undefined) {
      const code = undoCode();
      const phrase = undoPhrase(code);
      await insertConfirmation(tx, call, code, 'undo', phrase, deps.confirmSeconds);
      return `Para desfazer ${describeUndo(candidate)}, peça ao dono para dizer em voz alta: «${phrase}». Ele tem ${deps.confirmSeconds} segundos. Depois que ele disser, chame undo_last de novo.`;
    }
    if (!pending.heard) {
      return `Ainda não ouvi a confirmação. Peça ao dono para dizer em voz alta: «${pending.phrase}».`;
    }
    await consumeConfirmation(tx, pending.id);

    if (candidate.kind === 'revision') {
      const applier = deps.applier as Pick<RevisionApplier, 'undo'>;
      const result = await attempt(tx, () => applier.undo(tx, candidate.id, 'voice'));
      if (!result.ok) return toSpeech(result.error);
      return result.value.result.applied
        ? `Desfeita ${describeUndo(candidate)}. Vale a partir da próxima tarefa do agente.`
        : `Não desfiz ${describeUndo(candidate)}: a regressão falhou. Nada mudou.`;
    }
    // A página: a reversão é uma PROPOSTA (`shopify.revert_page`) que a política decide e o executor cumpre (INV-001, INV-002, G-65).
    const result = await attempt(tx, () =>
      requestRevert(tx, candidate.actionId, { force: false }, deps.revertTtlMinutes),
    );
    if (!result.ok) return toSpeech(result.error);
    return `Pedi para desfazer ${describeUndo(candidate)}: a política decide e o executor repõe a página anterior. Acompanhe nas Publicações do Jarvis.`;
  });
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
