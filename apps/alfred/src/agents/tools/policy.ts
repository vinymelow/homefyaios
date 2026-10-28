/**
 * Ferramentas de política e conhecimento: o que o DONO definiu (entrega, devolução, ofertas, calendário, regras da categoria).
 * Os arquivos nascem com `TODO(owner)`; o que não está definido volta como "não definido" e traz a regra de parar (INV-011): sem
 * faixa de entrega medida ninguém promete prazo, sem oferta ativa não há urgência, sem garantia ativa não existe a palavra.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import {
  christmasCutoff,
  deliveryLine,
  readPolicyFacts,
  slowestDeliveryDays,
  type SupplierRange,
} from '../../audit/knowledge-facts';
import { resourceRoot } from '../../lib/resources';
import type { AgentTool } from '../runner';
import { defineTool } from './base';
import type { ToolContext } from './context';

const rootOf = (ctx: ToolContext): string => ctx.root ?? resourceRoot();

/** A data da loja (`YYYY-MM-DD`) de um instante. */
export function storeDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

const slugTokens = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

/** O arquivo de categoria que melhor casa com o texto (`home-organization` ← "Home organization", "kitchen storage"…). */
export function matchCategory(
  category: string,
  available: readonly string[],
): { slug: string; score: number } | null {
  const wanted = new Set(slugTokens(category));
  let best: { slug: string; score: number } | null = null;
  for (const slug of available) {
    const tokens = slugTokens(slug);
    const score = tokens.filter((t) => wanted.has(t)).length * 2 + (slug === category ? 10 : 0);
    if (score > 0 && (best === null || score > best.score)) best = { slug, score };
  }
  return best;
}

const norm = (text: string | null): string => (text ?? '').trim().toLowerCase();

async function supplierRangeOf(ctx: ToolContext): Promise<SupplierRange | null> {
  const { rows } = await ctx.db.query<{ name: string | null }>(
    `SELECT s.name FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
    [ctx.productId],
  );
  const name = norm(rows[0]?.name ?? ctx.intake.supplier);
  const facts = readPolicyFacts(ctx.now(), ctx.root);
  return facts.suppliers.find((s) => norm(s.name) === name || norm(s.id) === name) ?? null;
}

export function policyTools(ctx: ToolContext): AgentTool[] {
  return [
    defineTool({
      name: 'get_category_rules',
      description:
        'As regras e o conhecimento da categoria do produto (arquivo de knowledge/categories). Passe a categoria; devolve o arquivo que mais combina, ou a lista das que existem.',
      shape: { category: z.string().min(2).max(120) },
      run: async ({ category }) => {
        const dir = `${rootOf(ctx)}/knowledge/categories`;
        const available = readdirSync(dir)
          .filter((f) => f.endsWith('.md'))
          .map((f) => f.slice(0, -3))
          .sort();
        const match = matchCategory(category, available);
        if (!match) return { matched: false, available };
        // A camada de revisões (M11) pode ter mudado o texto da categoria: vale o texto revisado, coberto pela versão do prompt.
        const revised = ctx.overlayFiles?.get(`knowledge/categories/${match.slug}.md`);
        return {
          matched: true,
          category: match.slug,
          text: revised ?? readFileSync(`${dir}/${match.slug}.md`, 'utf8').replace(/\r\n/g, '\n'),
        };
      },
    }),

    defineTool({
      name: 'get_shipping_policy',
      description:
        'A promessa de entrega que a política do dono sustenta para o fornecedor deste produto: a faixa MAIS LENTA (dias úteis) e a linha padrão da página. Fornecedor fora da tabela: nenhum prazo pode ser prometido.',
      shape: {},
      run: async () => {
        const facts = readPolicyFacts(ctx.now(), ctx.root);
        const supplier = await supplierRangeOf(ctx);
        return {
          tableDefined: facts.suppliers.length > 0,
          supplierMeasured: supplier !== null,
          supplier,
          deliveryLine: supplier ? deliveryLine(supplier) : null,
          slowestBusinessDays: supplier ? slowestDeliveryDays(supplier) : null,
          rule: supplier
            ? 'use só esta linha; nunca "fast", "express", "2-day" nem prazo mais curto que o máximo'
            : 'fornecedor sem faixa medida em shipping_policy.md: NÃO prometa prazo de entrega; escreva a linha de frete sem número',
        };
      },
    }),

    defineTool({
      name: 'get_returns_policy',
      description:
        'A política de devolução definida pelo dono (janela em dias). Sem política definida, a página não cita janela de devolução.',
      shape: {},
      run: async () => {
        const facts = readPolicyFacts(ctx.now(), ctx.root);
        return {
          defined: facts.returnsDefined,
          windowDays: facts.returnsWindowDays,
          guaranteeActive: facts.guaranteeActive,
          rule: facts.returnsDefined
            ? 'cite só a janela registrada aqui'
            : 'política de devolução ainda não definida pelo dono (TODO em returns_policy.md): não cite janela de devolução',
          guaranteeRule: facts.guaranteeActive
            ? 'a garantia está ativa: use só o texto de knowledge/brand/guarantee.md'
            : 'garantia não definida pelo dono: as palavras "garantia/guarantee/warranty/money-back" são proibidas',
        };
      },
    }),

    defineTool({
      name: 'get_active_offers',
      description:
        'As ofertas ATIVAS agora (status ACTIVE e dentro da janela). É a ÚNICA fonte de desconto, código, prazo e urgência: o que não está aqui não existe.',
      shape: {},
      run: async () => {
        const facts = readPolicyFacts(ctx.now(), ctx.root);
        return {
          now: ctx.now().toISOString(),
          offers: facts.activeOffers.map((o) => ({
            id: o.id,
            label: o.label,
            startsAt: o.startsAt?.toISOString() ?? null,
            endsAt: o.endsAt?.toISOString() ?? null,
            urgencyAllowed: o.urgencyAllowed,
          })),
          rule:
            facts.activeOffers.length === 0
              ? 'nenhuma oferta ativa: sem desconto, sem código, sem prazo, sem urgência'
              : 'só estas ofertas e só as frases de urgencyAllowed',
        };
      },
    }),

    defineTool({
      name: 'get_christmas_cutoff',
      description:
        'O último dia de pedido para prometer entrega no Natal, calculado para o fornecedor deste produto. Sem faixa medida, não há data.',
      shape: {},
      run: async () => {
        const supplier = await supplierRangeOf(ctx);
        if (!supplier) {
          return {
            defined: false,
            rule: 'fornecedor sem faixa medida: não prometa entrega de Natal',
          };
        }
        const year = Number(storeDate(ctx.now(), ctx.timeZone).slice(0, 4));
        return { defined: true, year, supplier: supplier.name, ...christmasCutoff(supplier, year) };
      },
    }),

    defineTool({
      name: 'get_calendar',
      description:
        'O calendário do trimestre (fases, marcos e rituais) e as fases que valem hoje na data da loja.',
      shape: {},
      run: async () => {
        const text = readFileSync(`${rootOf(ctx)}/knowledge/calendar/2026-q4.yaml`, 'utf8');
        const doc = parse(text) as {
          phases?: { id: string; from?: unknown; to?: unknown; date?: unknown; notes?: string }[];
          milestones?: { date: unknown; label: string }[];
        } | null;
        const today = storeDate(ctx.now(), ctx.timeZone);
        const day = (v: unknown): string | null =>
          v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' ? v : null;
        const current = (doc?.phases ?? []).filter((p) => {
          const date = day(p.date);
          if (date !== null) return date === today;
          const from = day(p.from);
          const to = day(p.to);
          return from !== null && to !== null && from <= today && today <= to;
        });
        return {
          today,
          timeZone: ctx.timeZone,
          currentPhases: current.map((p) => ({ id: p.id, notes: p.notes ?? null })),
          phases: (doc?.phases ?? []).map((p) => ({
            id: p.id,
            from: day(p.from),
            to: day(p.to),
            date: day(p.date),
            notes: p.notes ?? null,
          })),
          milestones: (doc?.milestones ?? []).map((m) => ({ date: day(m.date), label: m.label })),
        };
      },
    }),
  ];
}
