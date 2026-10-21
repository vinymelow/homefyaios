/**
 * Os motores do fluxo dos ativos da página (M5b), prontos para o orquestrador: o `alfred-scheduler` e as bancadas de teste os registram juntos
 * (a lista de motores de um playbook é fechada, `ENGINE_IDS`, e o boot confere).
 */
import type { ImageProviderId } from '@homefy/contracts';
import type { StepEngine } from '../../orchestrator/engines';
import type { PageAssetsConfig } from '../config';
import type { ImageProviderCatalog } from '../image-providers';
import { createApproveAssetsEngine } from './approve';
import { createProduceAssetsEngine } from './produce';

export interface PageAssetEnginesOptions {
  /** O provedor de imagem que o motor planeja (`IMAGE_PROVIDER`); `null`: nenhuma imagem é planejada. */
  provider: ImageProviderId | null;
  catalog: ImageProviderCatalog;
  config: PageAssetsConfig;
}

export function createPageAssetEngines(options: PageAssetEnginesOptions): StepEngine[] {
  return [
    createProduceAssetsEngine(options),
    createApproveAssetsEngine({ config: options.config }),
  ];
}
