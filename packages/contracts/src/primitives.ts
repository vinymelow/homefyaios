/**
 * Primitivas compartilhadas dos contratos. Dinheiro é inteiro (INV-010, ADR-030): em JSON, `number`
 * inteiro seguro. O `bigint` do banco só existe do lado do banco.
 */
import { z } from 'zod';

export const Uuid = z.uuid();
export const IsoDateTime = z.iso.datetime({ offset: true });
export const IsoDate = z.iso.date();

/** Centavos de USD (inteiro seguro; pode ser negativo, ex.: estorno). */
export const Cents = z.number().int().safe();
/** Centavos não negativos (preços, tetos, valor em risco). */
export const NonNegativeCents = Cents.min(0);
/** Micro-dólares (custo de IA). */
export const MicroUsd = z.number().int().safe().min(0);

export const ShopifyGid = (resource: string) =>
  z.string().regex(new RegExp(`^gid://shopify/${resource}/\\d+$`), `GID de ${resource} inválido`);

/**
 * Os agentes do pacote (ADR-023): A0 a A9 e, desde o M11 (ADR-049; T-1104), o Instrutor (`A10`), que transforma a queixa do dono numa
 * revisão de prompt ou num pedido de construção; desde o M14 (ADR-057; G-197), o Research (`A11`), que garimpa e tria candidatos ANTES
 * do A1. Agentes criados pela tela são `U01`–`U99` (`agents/agent-revision.ts`), não estão aqui.
 */
export const AGENT_IDS = [
  'A0',
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  'A8',
  'A9',
  'A10',
  'A11',
] as const;
export const AgentId = z.enum(AGENT_IDS);
export type AgentId = z.infer<typeof AgentId>;
export const ModelAlias = z.enum(['haiku', 'sonnet', 'opus']);

export const Channel = z.enum(['whatsapp', 'jarvis', 'voice']);
export type Channel = z.infer<typeof Channel>;

export const Platform = z.enum(['meta', 'tiktok', 'google']);
export type Platform = z.infer<typeof Platform>;

export const Risk = z.enum(['low', 'medium', 'high']);
export type Risk = z.infer<typeof Risk>;

/** Estágios do produto (IMPLEMENTATION.md §5.2). */
export const PRODUCT_STAGES = [
  'SUBMITTED',
  'INTAKE',
  'INTELLIGENCE',
  'RESEARCH',
  'NEEDS_DATA',
  'STRATEGY',
  'COPY',
  'PAGE_BUILD',
  'AUDIT',
  'REWORK',
  'BLOCKED',
  'STAGED',
  'PUBLISHED',
  'CREATIVE_BRIEF',
  'CREATIVES',
  'CREATIVE_REVIEW',
  'AD_TEST_READY',
  'TESTING',
  'LEARN',
  'SCALING',
  'FATIGUE',
  'PAUSED_STOCK',
  'KILLED',
  'ARCHIVED',
] as const;
export const ProductStage = z.enum(PRODUCT_STAGES);
export type ProductStage = z.infer<typeof ProductStage>;

/**
 * De onde um candidato a produto veio (M5a, ADR-044): o link que o dono mandou (`owner_submission`), ou a descoberta proativa
 * semanal (`proactive_discovery`). Fica aqui, nos primitivos, porque o evento `product.submitted` (eventos) e o `IntelBrief`
 * (agentes) usam o MESMO contrato.
 */
export const SOURCE_MODES = ['owner_submission', 'proactive_discovery'] as const;
export const SourceMode = z.enum(SOURCE_MODES);
export type SourceMode = z.infer<typeof SourceMode>;

export const KillswitchLevel = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type KillswitchLevel = z.infer<typeof KillswitchLevel>;

/**
 * Mesma expressão do CHECK de `events.actor` no banco; um teste confere que não divergem. `agent:A10` é o Instrutor (M11; ADR-049; migração
 * 0029; ficha e runtime no T-1104); `agent:A11` é o Research (M14; ADR-057; migração 0041); `agent:U01`–`agent:U99` são os agentes criados pela tela Agentes (T-1109; migração 0031).
 */
export const ACTOR_PATTERN =
  '^(agent:(A(1[01]|[0-9])|U(0[1-9]|[1-9][0-9]))|engine:E[1-3]|executor:X[1-5]|operator|shopify|meta|tiktok|system)$';
export const Actor = z.string().regex(new RegExp(ACTOR_PATTERN), 'ator inválido');
export type Actor = z.infer<typeof Actor>;
