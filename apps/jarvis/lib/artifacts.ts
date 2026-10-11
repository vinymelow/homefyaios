/**
 * Lê o conteúdo de um artefato HTML como a API o entrega (`ArtifactDetail.content`, ADR-035: o HTML já saiu da API passado de
 * novo pelo sanitizador). O Jarvis não valida o contrato do agente (isso é da Alfred): só extrai o que a tela mostra, e o que
 * não bate vira ausência, nunca erro de tela.
 */
export interface HtmlContent {
  html: string;
  bytes: number | null;
  sections: string[];
  /** O que o A4 pediu e não tinha (imagem, medida...), para o dono providenciar. */
  missingAssets: { need: string; why: string }[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function readHtmlContent(content: unknown): HtmlContent | null {
  if (!isRecord(content) || typeof content.html !== 'string') return null;
  const sections = Array.isArray(content.sections)
    ? content.sections.filter((s): s is string => typeof s === 'string')
    : [];
  const missingAssets = Array.isArray(content.missing_assets)
    ? content.missing_assets.flatMap((asset) =>
        isRecord(asset) && typeof asset.need === 'string'
          ? [{ need: asset.need, why: typeof asset.why === 'string' ? asset.why : '' }]
          : [],
      )
    : [];
  return {
    html: content.html,
    bytes: typeof content.bytes === 'number' ? content.bytes : null,
    sections,
    missingAssets,
  };
}

/** Os nomes das seções da página (§10.2) como o dono as lê. */
export const SECTION_LABEL: Record<string, string> = {
  promise: 'Promessa',
  visual_proof: 'Prova visual',
  benefits: 'Benefícios',
  how_it_works: 'Como funciona',
  specs: 'Especificações',
  shipping_returns: 'Envio e devoluções',
  faq: 'Perguntas frequentes',
  guarantee: 'Garantia',
};
