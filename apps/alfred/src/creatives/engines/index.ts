/**
 * Os motores do fluxo de criativos (`PLB-CREATIVE-001`), prontos para o orquestrador: o `alfred-scheduler` e as bancadas de teste os
 * registram juntos (a lista de motores de um playbook é fechada, `ENGINE_IDS`, e o boot confere).
 */
import type { StepEngine } from '../../orchestrator/engines';
import type { CreativesConfig } from '../config';
import type { VideoProviderCatalog } from '../video-providers';
import { createApproveRoundEngine } from './approve-round';
import { createProduceEngine } from './produce';
import { createReviewEngine } from './review';

export interface CreativeEnginesOptions {
  providers: VideoProviderCatalog;
  config: CreativesConfig;
}

export function createCreativeEngines(options: CreativeEnginesOptions): StepEngine[] {
  return [
    createApproveRoundEngine(options),
    createProduceEngine(options),
    createReviewEngine({ config: options.config }),
  ];
}
