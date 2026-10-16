/**
 * Ferramentas do Diretor de Criativos (A6; M5, ADR-041; RECONCILIATION G-104, G-123): o que já existe de conceitos e o que o dono
 * achou deles. Só lê, e só o que é do produto da tarefa (os conceitos dos OUTROS produtos vêm sem nome nem id, só as cinco escolhas).
 * A nota que o dono escreveu numa rejeição é texto digitado por uma pessoa: vai em `untrusted`, como dado (INV-004).
 */
import {
  freeConceptIds,
  readAccountConcepts,
  readOwnConcepts,
  readOwnerReviews,
} from '../creative-history';
import type { AgentTool } from '../runner';
import { defineTool, untrusted } from './base';
import type { ToolContext } from './context';

/** Quantos ids livres a ferramenta oferece (uma rodada tem no máximo 5 conceitos). */
const FREE_IDS_SHOWN = 8;

export function creativeTools(ctx: ToolContext): AgentTool[] {
  return [
    defineTool({
      name: 'get_concept_history',
      description:
        'Os conceitos que ESTE produto já tem (de qualquer rodada, com as cinco escolhas de cada um e como terminaram os vídeos), o que o dono aprovou ou rejeitou e por quê, os conceitos vivos dos OUTROS produtos da conta e os ids de conceito ainda livres (o id de um conceito nunca se repete no produto). Um conceito novo muda ao menos duas das cinco dimensões de cada conceito que o produto já fez; uma iteração aponta o pai e muda uma só.',
      shape: {},
      run: async () => {
        const [own, account, reviews] = await Promise.all([
          readOwnConcepts(ctx.db, ctx.productId),
          readAccountConcepts(ctx.db, ctx.productId),
          readOwnerReviews(ctx.db, ctx.productId),
        ]);
        return {
          freeConceptIds: freeConceptIds(
            own.map((c) => c.conceptId),
            FREE_IDS_SHOWN,
          ),
          productConcepts: own,
          // Sem id nem rodada: o A6 só precisa saber QUE ideias existem na conta, não de quem são.
          accountConcepts: account.map((c) => ({
            angle: c.angle,
            format: c.format,
            persona: c.persona,
            setting: c.setting,
            proofType: c.proofType,
            productionMode: c.productionMode,
          })),
          ...untrusted('owner_reviews', reviews),
          rule:
            own.length === 0 && account.length === 0
              ? 'nenhum conceito feito ainda: é a primeira rodada, sem histórico de rejeição'
              : 'não repita um conceito que o produto já fez nem uma ideia que o dono rejeitou pelo mesmo motivo; nunca cite desempenho de anúncio: não há dado de anúncio neste marco',
        };
      },
    }),
  ];
}
