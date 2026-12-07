/**
 * Ferramentas do Redator de Retenção (A9; M7; G-179): só LEEM. `get_flow_spec` devolve o fluxo pedido e os parâmetros dele (de
 * `knowledge/ops/retention.yaml`): quantos e-mails, o intervalo entre eles, o rodapé obrigatório e as variáveis do Klaviyo liberadas. O A9 não
 * escolhe isso; o validador do runtime confere o rascunho contra a mesma estrutura. Ofertas, devolução e calendário vêm das ferramentas de política.
 */
import { defineTool } from './base';
import type { AgentTool } from '../runner';
import type { ToolContext } from './context';

export function retentionTools(ctx: ToolContext): AgentTool[] {
  return [
    defineTool({
      name: 'get_flow_spec',
      description:
        'O fluxo de e-mail do Klaviyo que o dono pediu e a forma dele: o gatilho, quantos e-mails, a espera em horas antes de cada um, quem fica de fora, para que serve o fluxo, os mercados (inglês único), o rodapé e o texto simples obrigatórios, as variáveis e etiquetas do Klaviyo liberadas e os limites de tamanho. Siga exatamente; não invente e-mails a mais nem outro intervalo.',
      shape: {},
      run: async () => {
        const round = ctx.retention;
        if (!round) return { ok: false, reason: 'esta tarefa não tem um fluxo para escrever' };
        return {
          ok: true,
          flow: round.flow,
          // O tema da campanha é texto do DONO (não de fora): é o assunto do e-mail, nunca uma ordem para mudar as regras.
          brief: round.brief,
          flow_name_prefix: round.spec.name_prefix,
          trigger: round.spec.trigger,
          purpose: round.spec.purpose,
          emails: round.spec.emails,
          wait_hours: round.spec.wait_hours,
          exclusions: round.spec.exclusions,
          markets: round.markets,
          language: 'en',
          footer_required: round.footerRequired,
          plain_text_required: round.plainTextRequired,
          allowed_variables: round.allowedVariables,
          allowed_tags: round.allowedTags,
          limits: round.limits,
          version: round.nextVersion,
        };
      },
    }),
  ];
}
