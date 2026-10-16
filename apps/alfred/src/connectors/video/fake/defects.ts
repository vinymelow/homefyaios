/**
 * Os defeitos que a falsa do provedor de vídeo sabe injetar. Os quatro primeiros estragam o ARQUIVO (a sonda os vê: formato, proporção,
 * duração, áudio); os três seguintes estragam o que o vídeo "mostra" (o manifesto, que só o inspetor falso lê); o último é o provedor
 * dizendo que a geração falhou. Módulo mínimo, sem o arquivo-modelo, para a configuração do serviço poder validar a lista sem carregá-lo.
 */
export const DEFECT_KINDS = [
  'landscape',
  'too_short',
  'no_audio',
  'not_mp4',
  'wrong_product',
  'garbled_text',
  'brand_visible',
  'provider_failed',
] as const;
export type DefectKind = (typeof DEFECT_KINDS)[number];
