/**
 * Roteiro do A4 (Construtor de Página) no modo falso: monta a descrição do produto com os componentes aprovados, na ordem do
 * celular, SEM acrescentar nada que não esteja na copy ou nos fatos (a tabela de especificações sai só de fatos FACT). Imagem só
 * se já estiver no CDN da Shopify; senão a falta vai para `missing_assets`. Roda o `validate_html` em laço até passar, como o
 * agente de verdade (skill pdp-assembly).
 */
import type { CopyDoc, HtmlFragment } from '@homefy/contracts/agents';
import { assemblePage } from '@homefy/html';
import { call, clip, contentOf, type FakeScript, type Json } from './common';

const SPEC_LABELS: Readonly<Record<string, string>> = {
  material: 'Material',
  'dimensions.external': 'Dimensions',
  weight: 'Weight',
  load_capacity: 'Load capacity',
  color: 'Color',
  'package.contents': 'In the box',
  'connectivity.bluetooth': 'Bluetooth',
  'power.battery': 'Battery',
  'power.charging': 'Charging',
  'power.source': 'Power',
  'video.resolution': 'Resolution',
};

export const a4: FakeScript = async (ctx) => {
  const copy = contentOf(await call(ctx, 'get_copy')) as Json;
  if (!copy) throw new Error('a copy não existe: o A4 só roda depois do A3');
  const facts = (contentOf(await call(ctx, 'list_facts')) ?? []) as Json[];
  const media = await call(ctx, 'list_product_media');
  const returns = await call(ctx, 'get_returns_policy');

  if (copy.status !== 'OK') {
    return {
      html: '',
      bytes: 0,
      sections: [],
      images_used: [],
      missing_assets: [],
      theme_gaps: [],
      validation_report: {
        passed: false,
        errors: ['THIN_FACTS: a copy está incompleta, não há página para montar'],
        self_check: [],
      },
    } satisfies HtmlFragment;
  }

  const images = ((contentOf(media)?.images ?? []) as { url: string; alt: string }[]).filter((i) =>
    i.url.startsWith('https://cdn.shopify.com/'),
  );
  const proof = images[0] ?? null;
  const specs = facts
    .filter((f) => f.class === 'FACT' && f.key in SPEC_LABELS)
    .slice(0, 12)
    .map((f) => ({
      label: SPEC_LABELS[f.key as string] as string,
      value: f.unit ? `${f.value} ${f.unit}` : String(f.value),
    }));

  const content = {
    headline: copy.page.headline as string,
    subheadline: copy.page.subheadline as string,
    proof: proof
      ? { src: proof.url, alt: proof.alt || copy.page.headline, caption: copy.page.headline }
      : null,
    benefits: (copy.page.benefits as { text: string }[]).map((b) => ({ text: b.text })),
    steps: (copy.page.how_it_works as { step: string }[]).map((s) => s.step),
    specs,
    shippingLine: copy.page.shipping_line as string,
    returnsLine: returns.defined
      ? `Easy returns: ${returns.windowDays} days from delivery.`
      : 'See our returns policy for details.',
    faq: (copy.page.faq as { q: string; a: string }[]).map((f) => ({ q: f.q, a: f.a })),
    guarantee: copy.page.guarantee_line
      ? { title: 'Our guarantee', text: copy.page.guarantee_line as string }
      : null,
  };
  const awareness = copy.strategy.awareness as CopyDoc['strategy']['awareness'];

  let html = assemblePage(content, { awareness });
  let report = (await call(ctx, 'validate_html', { html, awareness })) as Json;
  // O laço do agente: se o validador devolveu a versão limpa, usa-se ela e valida-se de novo (uma volta).
  if (!report.passed && report.sanitizedHtml) {
    html = report.sanitizedHtml as string;
    report = await call(ctx, 'validate_html', { html, awareness });
  }

  return {
    html,
    bytes: Buffer.byteLength(html),
    sections: report.sections,
    images_used: proof
      ? [{ url: proof.url, alt: clip(proof.alt || copy.page.headline, 200), role: 'in_use' }]
      : [],
    missing_assets: proof
      ? []
      : [
          {
            need: clip(
              `Photo of the product in use, for the visual-proof section (${copy.page.headline})`,
              200,
            ),
            why: 'Só há imagens do fornecedor, fora do CDN da Shopify; a página não pode usá-las. Envie a foto real ou peça ao Diretor de Criativos.',
            for_agent: 'creative-director',
          },
        ],
    // O agente falso não lê a checklist do tema: nunca relata lacuna que ninguém mediu.
    theme_gaps: [],
    validation_report: {
      passed: report.passed === true,
      errors: (report.errors as { code: string; message: string }[]).map((e) =>
        clip(`${e.code}: ${e.message}`, 300),
      ),
      self_check: [
        'Only approved components, in the mobile order',
        'Specifications come from FACT items only, with units',
        'No claim, number, offer or urgency beyond the CopyDoc',
        'Images only from cdn.shopify.com; missing ones are in missing_assets',
      ],
    },
  } satisfies HtmlFragment;
};
