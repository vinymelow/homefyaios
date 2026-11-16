/**
 * Monta o TEXTO do prompt de design a partir de um `DesignBrief` (ADR-063). Função pura: a parte fixa é a do prompt que o dono
 * aprovou (Curlify, 16/11/2026; molde em `knowledge/frameworks/pdp-design-prompt.md`), e as partes variáveis vêm só do brief.
 * Bloco `null` ou vazio sai da arquitetura e os seguintes são renumerados; marcador vira `{{NOME}}`.
 */
import type { DesignBrief } from '@homefy/contracts/agents';

const money = (cents: number): string => {
  const dollars = Math.trunc(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? `$${dollars}` : `$${dollars}.${String(rest).padStart(2, '0')}`;
};

const ph = (name: string): string => `{{${name}}}`;
const has = (brief: DesignBrief, name: string): boolean => brief.placeholders.includes(name);

function productData(brief: DesignBrief): string[] {
  const p = brief.product;
  const price =
    p.compare_at_cents === null
      ? `- Product: ${p.name}. Price ${money(p.price_cents)}.`
      : `- Product: ${p.name}. Price ${money(p.price_cents)}, compare-at ${money(p.compare_at_cents)}.`;
  const lines = [price];
  if (p.variants.length > 0) lines.push(`- Variants: ${p.variants.join(', ')} (same price).`);
  for (const fact of brief.facts) lines.push(`- ${fact.text}`);
  if (brief.placeholders.length > 0)
    lines.push(`- ${brief.placeholders.map(ph).join(', ')}: visible placeholders until supplied.`);
  const banned = brief.banned.length > 0 ? `${brief.banned.map((b) => `"${b}"`).join(', ')}, ` : '';
  lines.push(
    `- Do not use: ${banned}sold counters, countdown timers, or any review, rating, number or certification not listed here.`,
  );
  return lines;
}

function architecture(brief: DesignBrief): string[] {
  const b = brief.blocks;
  const name = brief.product.name;
  const ticker = [
    has(brief, 'SHIPPING_PROMISE') ? ph('SHIPPING_PROMISE') : null,
    has(brief, 'GUARANTEE') ? ph('GUARANTEE') : null,
    'Secure checkout',
  ]
    .filter((x): x is string => x !== null)
    .join(' · ');
  const rating = has(brief, 'RATING') ? `${ph('RATING')} row, ` : '';
  const compare = brief.product.compare_at_cents === null ? 'price' : 'price with compare-at';
  const swatches =
    brief.product.variants.length > 1 ? 'variant swatches that swap the gallery, ' : '';
  const items: string[] = [
    `Announcement ticker. Seamless loop of ${ticker}. Pauses on hover.`,
    'Header. Logo, short nav, cart. Sticky, shrinks on scroll. Mobile: drill-down menu.',
    `Hero buy module. Desktop: gallery left, buy box right and sticky while the gallery scrolls. Buy box: ${rating}title, one-line benefit, ${compare}, ${swatches}quantity, Add to cart, three reassurance lines with icons. Mobile: swipe gallery with dots, then buy box, CTA full width. Headline direction: "${brief.headline_direction}"`,
    'Trust bar. Four icon + label items from the product data. Mobile 2x2.',
  ];
  if (b.problem !== null)
    items.push(`Problem. Full-width lifestyle image, then single-column text: ${b.problem.text}`);
  if (b.steps.length > 0 || b.feature_cards.length > 0) {
    const steps =
      b.steps.length > 0
        ? ` Steps: ${b.steps.map((s) => `${s.title} (${s.text})`).join('; ')}.`
        : '';
    const cards =
      b.feature_cards.length > 0
        ? ` Feature cards: ${b.feature_cards.map((c) => `${c.title} (${c.text})`).join('; ')}. Mobile: swipeable row with snap.`
        : '';
    items.push(`How it works.${steps}${cards}`);
  }
  if (b.guide !== null)
    items.push(
      `${b.guide.title}. Simple card in ${b.guide.columns.length} columns: ${b.guide.columns.map((c) => `${c.label}: ${c.value}`).join(' / ')}.`,
    );
  if (has(brief, 'REVIEWS[]') || has(brief, 'UGC_MEDIA[]'))
    items.push(
      `Social proof. Review cards fed by ${ph('REVIEWS[]')}, then three vertical video tiles from ${ph('UGC_MEDIA[]')}. If both are empty, hide the whole section.`,
    );
  if (b.without_with !== null || b.big_figure !== null) {
    const lists =
      b.without_with === null
        ? ''
        : ` Two lists side by side. Without: ${b.without_with.without.join('; ')}. With ${name}: ${b.without_with.with.join('; ')}.`;
    const figure =
      b.big_figure === null
        ? ''
        : ` One oversized figure: "${b.big_figure.figure}", caption "${b.big_figure.caption}".`;
    items.push(`Without / With.${lists}${figure} CTA.`);
  }
  if (b.use_case !== null)
    items.push(`Use case. Split section, image and text: ${b.use_case.text}`);
  if (brief.product.variants.length > 1)
    items.push(
      `Variants. One large tile per variant (${brief.product.variants.join(', ')}); tapping one selects it and scrolls to the buy module.`,
    );
  if (b.box.length > 0 || b.specs.length > 0) {
    const box = b.box.length > 0 ? ` In the box: ${b.box.join(', ')}.` : '';
    const specs =
      b.specs.length > 0
        ? ` Specifications table: ${b.specs.map((s) => `${s.label}: ${s.value}`).join('; ')}.`
        : '';
    items.push(`What's in the box + specifications.${box}${specs}`);
  }
  const guarantee = has(brief, 'GUARANTEE') ? `Guarantee band with ${ph('GUARANTEE')} + ` : '';
  items.push(`${guarantee}FAQ accordion (${b.faq_topics.join(', ')}). One item open at a time.`);
  items.push('Final CTA band with product image, price and Add to cart.');
  items.push('Footer: policies, one support contact, payment icons, newsletter.');
  return items.map((text, i) => `${i + 1}. ${text}`);
}

export function renderDesignPrompt(brief: DesignBrief): string {
  const reference =
    brief.layout_reference === null
      ? []
      : [
          `- Layout and motion reference: ${brief.layout_reference}. Take section rhythm, spacing, density and scroll behaviour only. No copy, images, logos, colours or fonts from it.`,
        ];
  return [
    'ROLE',
    `You are a senior ${brief.category_role} e-commerce designer and conversion copywriter. Redesign the product page below from scratch. The new page must feel like a premium brand, load fast and sell on mobile first. This page follows a reusable Shopify product template, so every section must be modular.`,
    '',
    'REFERENCES',
    `- Current page (content source only, not a design reference): ${brief.product.url}`,
    ...reference,
    '- Attached: product photos and the Homefy logo. Use them; do not redraw the product differently from the photos.',
    '',
    'BRAND DIRECTION',
    brief.brand_direction,
    'Generous white space, rounded 16px corners, soft shadows, large photography. No stock "sale" graphics, no red urgency badges, no clashing seasonal banners.',
    '',
    'PRODUCT DATA (single source of truth; never invent facts beyond this)',
    ...productData(brief),
    '',
    'PAGE ARCHITECTURE (top to bottom; each item = one independent section)',
    ...architecture(brief),
    'Sticky mobile bar: appears once the hero Add to cart leaves the viewport, with thumbnail, price and Add to cart.',
    '',
    'COPY RULES',
    'Rewrite everything in clean, warm, natural English; zero typos. Outcome first, mechanism second, proof third. Headlines under 8 words, paragraphs under 3 lines, each fact said once.',
    '',
    'MOTION SYSTEM',
    '- Scroll reveal: fade up 24px, 500ms ease-out, once; children stagger 80ms.',
    '- Ticker: linear loop 30-40s, pause on hover/touch.',
    '- Gallery: swipe with snap; image cross-fade 250ms on variant change.',
    '- Clips autoplay muted when 50% in view, pause when out.',
    '- The oversized figure scales in on entry. Buttons lift 2px on hover, 150ms.',
    '- Accordions and Read more animate height 250ms. Anchors scroll smoothly with header offset. Honour prefers-reduced-motion.',
    '',
    'RESPONSIVE',
    'Mobile-first. Breakpoints 390 / 768 / 1280. Tap targets 44px minimum. No horizontal overflow. Deliver desktop (1440) and mobile (390) frames per section.',
    '',
    'ASSETS TO PRODUCE (placeholders with brief and dimensions printed on the frame)',
    ...brief.assets.map((a) => `- ${a.name}: ${a.brief} ${a.ratio}.`),
    '',
    'TEMPLATE READINESS',
    'Name each section as a reusable block and list its editable fields. Mark which map to Shopify product data (title, price, compare-at, variants, media) and which need metafields. Mark every unverified value with data-ph="NAME". Any section must be removable without breaking the page.',
    '',
    'OUTPUT',
    '1. Full page, desktop and mobile. 2. Section map with field list. 3. Asset list with briefs. 4. List of every placeholder still to be filled.',
  ].join('\n');
}
