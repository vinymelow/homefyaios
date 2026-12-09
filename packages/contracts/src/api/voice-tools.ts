/**
 * As ferramentas da voz, ENTRADA e SAÍDA (M4/M12; ADR-040, ADR-054 ponto 4; INV-004, INV-026). Só o servidor as valida (`POST /voice/tools/:name`):
 * ficam num módulo à parte de `voice.ts` para os esquemas não irem no JavaScript da primeira carga do Jarvis (INV-023), que só precisa da sessão e
 * dos nomes. Entrada estrita: campo a mais é erro, e o modelo recebe o motivo e tenta de novo.
 */
import { z } from 'zod';
import { DashboardPeriod } from '../dashboard';
import { APPROVAL_DECISIONS } from './approvals';
import { DepartmentId } from './departments';
import type { VoiceClientToolName, VoiceToolName } from './voice';

/** O cartão que o modelo cita. Modelos às vezes mandam o número como texto ("214"): aceita, mas só dígitos. */
const CardCode = z.union([
  z.number().int().positive().max(2_000_000_000),
  z
    .string()
    .regex(/^[0-9]{1,10}$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(2_000_000_000)),
]);

const Level = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal('1').transform(() => 1 as const),
  z.literal('2').transform(() => 2 as const),
  z.literal('3').transform(() => 3 as const),
]);

/** O produto que o dono nomeia: o id, ou um pedaço do título (o servidor exige que case com UM produto só; senão pergunta). */
const ProductRef = z.string().trim().min(2).max(120);

/** A entrada de cada ferramenta: estrita (campo a mais é erro; o modelo recebe o motivo e tenta de novo). */
export const VoiceToolInputs = {
  get_status: z.strictObject({}),
  list_pending_decisions: z.strictObject({}),
  explain: z.strictObject({ code: CardCode }),
  decide: z.strictObject({ code: CardCode, decision: z.enum(APPROVAL_DECISIONS) }),
  /** Subir é sempre seguro; descer não existe como ferramenta de voz (INV-015). */
  engage_killswitch: z.strictObject({
    level: Level,
    reason: z.string().trim().min(1).max(200).optional(),
  }),
  /** `PRODUTO <link> <notas>` falado: o link é `http(s)` e as notas são DADO (INV-004), como no WhatsApp (G-91). */
  submit_product: z.strictObject({
    url: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .refine((u) => /^https?:\/\//i.test(u), 'o link precisa começar com http:// ou https://'),
    notes: z.string().trim().max(2000).optional(),
  }),
  /** `FALHA <cartão> <texto>` falado (ADR-049 §1): a queixa do dono sobre a entrega por trás do cartão; o texto é dele. */
  report_failure: z.strictObject({
    code: CardCode,
    text: z.string().trim().min(3).max(2000),
  }),
  /** Pede a rodada de criativos de um produto (`POST /api/products/:id/creatives`): o produto pelo nome ou pelo id; a nota é DADO. */
  request_creatives: z.strictObject({
    product: ProductRef,
    note: z.string().trim().min(1).max(500).optional(),
  }),
  /** Pede o plano de teste de anúncios (`POST /api/products/:id/ads/plan`); nada é criado na Meta por este pedido. */
  request_ad_plan: z.strictObject({
    product: ProductRef,
    note: z.string().trim().min(1).max(500).optional(),
  }),
  department_metrics: z.strictObject({ department: DepartmentId }),
  /** Desfaz a última ação do dono que tenha reversão registrada; em duas fases com prova de fala, como o `decide`. */
  undo_last: z.strictObject({}),
  /** O catálogo espelhado (ADR-072): sem `product`, o retrato da loja; com ele, a ficha de UM produto pelo nome. */
  store_catalog: z.strictObject({ product: ProductRef.optional() }),
  /** O Painel (ADR-069) falado: vendas, margem, anúncios e custo do sistema no período. Sem período, hoje. */
  store_numbers: z.strictObject({ period: DashboardPeriod.default('today') }),
} as const satisfies Record<VoiceToolName, z.ZodType>;

/** A entrada das ferramentas de CLIENTE (o navegador as valida antes de agir). */
export const VoiceClientToolInputs = {
  show_card: z.strictObject({ code: CardCode }),
  show_department: z.strictObject({ department: DepartmentId }),
} as const satisfies Record<VoiceClientToolName, z.ZodType>;

/** A resposta de toda ferramenta: um texto curto, em português, para o modelo falar. */
export const VoiceToolResult = z.strictObject({ result: z.string().min(1).max(1500) });
export type VoiceToolResult = z.infer<typeof VoiceToolResult>;
