/**
 * O que a tarefa do A9 recebe: o fluxo pedido e os parâmetros dele (de `knowledge/ops/retention.yaml`). O validador do runtime confere o
 * rascunho contra ESTA mesma estrutura, então o modelo não escolhe quantos e-mails nem o intervalo entre eles.
 */
import type { RetentionFlow } from '@homefy/contracts/agents';
import type { RetentionConfig, RetentionFlowSpec } from './config';

export interface RetentionRound {
  flow: RetentionFlow;
  requestId: string;
  /** O tema que o dono pediu para a campanha (T-729); `null` nos fluxos. */
  brief: string | null;
  /** A versão que este rascunho terá (a seguinte à última do fluxo). */
  nextVersion: number;
  spec: RetentionFlowSpec;
  markets: RetentionConfig['markets'];
  footerRequired: string[];
  plainTextRequired: string[];
  allowedVariables: string[];
  allowedTags: string[];
  limits: RetentionConfig['limits'];
}

export function roundOf(
  config: RetentionConfig,
  flow: RetentionFlow,
  requestId: string,
  nextVersion: number,
  brief: string | null = null,
): RetentionRound {
  return {
    flow,
    requestId,
    brief: flow === 'campaign' ? brief : null,
    nextVersion,
    spec: config.flows[flow],
    markets: config.markets,
    footerRequired: config.footer_required,
    plainTextRequired: config.plain_text_required,
    allowedVariables: config.allowed_variables,
    allowedTags: config.allowed_tags,
    limits: config.limits,
  };
}
