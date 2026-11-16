# The design prompt (template v1): how a product becomes a page brief for the design tool

Loaded by: A4 · Decision: ADR-063 · Master: `pdp-design-master.md`. The prompt below is the owner's approved Curlify
prompt with the product-specific parts turned into slots. Fixed text stays word for word; slots in `[[double brackets]]`
are filled from the Intel Brief (facts), the CopyDoc (copy and direction) and the image kit. A slot with no verified
value becomes a visible placeholder `{{NAME}}` in the prompt, never an invented value.

## Slots
| Slot | Filled from | Rule |
| --- | --- | --- |
| `[[CATEGORY_ROLE]]` | product category | e.g. "DTC beauty", "DTC wellness device", "DTC home" |
| `[[CURRENT_PAGE_URL]]` | the product's store URL | content source only |
| `[[LAYOUT_REFERENCE]]` | reference chosen by the owner or by A2's teardown | structure, rhythm and motion only |
| `[[BRAND_DIRECTION]]` | `knowledge/brand/voice.md` + the variant that gives the accent | one accent colour |
| `[[PRODUCT_DATA]]` | FACT rows (class FACT only), price and variants from the store | one line per fact; INFERENCE, CLAIM and UNVERIFIED become `{{...}}` |
| `[[PLACEHOLDERS]]` | everything the page needs and we cannot prove yet | always includes `{{SHIPPING_PROMISE}}`, `{{DELIVERY_TIME}}`, `{{GUARANTEE}}`, `{{RATING}}`, `{{REVIEW_COUNT}}`, `{{REVIEWS[]}}`, `{{UGC_MEDIA[]}}`, `{{SUPPORT_EMAIL}}` until real |
| `[[BANNED]]` | `brand/forbidden_claims.md` + category rules | always: awards, "#1", sold counters, countdown timers, any rating or certification not listed |
| `[[HEADLINE_DIRECTION]]` | CopyDoc headline | one line |
| `[[PROBLEM]]`, `[[STEPS]]`, `[[FEATURE_CARDS]]`, `[[GUIDE]]`, `[[WITHOUT_WITH]]`, `[[BIG_FIGURE]]`, `[[USE_CASE]]`, `[[BOX]]`, `[[SPECS]]`, `[[FAQ_TOPICS]]` | CopyDoc blocks, each tied to fact ids | a block with no facts is dropped from the architecture, not filled |
| `[[ASSETS]]` | image kit (`product-page-base.md`) + `visual_blueprint` | brief and ratio per asset |

## The prompt
```text
ROLE
You are a senior [[CATEGORY_ROLE]] e-commerce designer and conversion copywriter. Redesign
the product page below from scratch. The new page must feel like a premium brand, load fast
and sell on mobile first. This page follows a reusable Shopify product template, so every
section must be modular.

REFERENCES
- Current page (content source only, not a design reference): [[CURRENT_PAGE_URL]]
- Layout and motion reference: [[LAYOUT_REFERENCE]]. Take section rhythm, spacing, density
  and scroll behaviour only. No copy, images, logos, colours or fonts from it.
- Attached: product photos and the Homefy logo. Use them; do not redraw the product
  differently from the photos.

BRAND DIRECTION
[[BRAND_DIRECTION]]
Generous white space, rounded 16px corners, soft shadows, large photography. No stock
"sale" graphics, no red urgency badges, no clashing seasonal banners.

PRODUCT DATA (single source of truth; never invent facts beyond this)
[[PRODUCT_DATA]]
- [[PLACEHOLDERS]]: visible placeholders until supplied.
- Do not use: [[BANNED]], or any review, rating, number or certification not listed here.

PAGE ARCHITECTURE (top to bottom; each item = one independent section)
1. Announcement ticker. Seamless loop of {{SHIPPING_PROMISE}} · {{GUARANTEE}} · Secure checkout.
2. Header. Logo, short nav, cart. Sticky, shrinks on scroll. Mobile: drill-down menu.
3. Hero buy module. Desktop: gallery left, buy box right and sticky while the gallery
   scrolls. Buy box: {{RATING}} row, title, one-line benefit, price with compare-at,
   colour swatches that swap the gallery, quantity, Add to cart, three reassurance lines.
   Mobile: swipe gallery with dots, then buy box, CTA full width.
   Headline direction: [[HEADLINE_DIRECTION]]
4. Trust bar. Four icon + label items from the product data. Mobile 2x2.
5. Problem. Full-width lifestyle image, then single-column text: [[PROBLEM]]
6. How it works. [[STEPS]] Then feature cards: [[FEATURE_CARDS]] Mobile: swipeable row.
7. Product guide. [[GUIDE]]
8. Social proof. Review cards fed by {{REVIEWS[]}}, then three vertical video tiles from
   {{UGC_MEDIA[]}}. If both are empty, hide the whole section.
9. Without / With. [[WITHOUT_WITH]] then one oversized figure: [[BIG_FIGURE]] CTA.
10. Use case. [[USE_CASE]]
11. Variants. One large tile per variant; tapping one selects it and scrolls to the buy module.
12. What's in the box + specifications table. [[BOX]] [[SPECS]]
13. Guarantee band with {{GUARANTEE}} + FAQ accordion ([[FAQ_TOPICS]]). One item open at a time.
14. Final CTA band with product image, price and Add to cart.
15. Footer: policies, one support contact, payment icons, newsletter.
Sticky mobile bar: appears once the hero Add to cart leaves the viewport.

COPY RULES
Rewrite everything in clean, warm, natural English; zero typos. Outcome first, mechanism
second, proof third. Headlines under 8 words, paragraphs under 3 lines, each fact said once.

MOTION SYSTEM
- Scroll reveal: fade up 24px, 500ms ease-out, once; children stagger 80ms.
- Ticker: linear loop 30-40s, pause on hover/touch.
- Gallery: swipe with snap; image cross-fade 250ms on colour change.
- Clips autoplay muted when 50% in view, pause when out.
- The big figure scales in on entry. Buttons lift 2px on hover, 150ms.
- Accordions and Read more animate height 250ms. Honour prefers-reduced-motion.

RESPONSIVE
Mobile-first. Breakpoints 390 / 768 / 1280. Tap targets 44px minimum. No horizontal
overflow. Deliver desktop (1440) and mobile (390) frames per section.

ASSETS TO PRODUCE (placeholders with brief and dimensions printed on the frame)
[[ASSETS]]

TEMPLATE READINESS
Name each section as a reusable block and list its editable fields. Mark which map to
Shopify product data (title, price, compare-at, variants, media) and which need metafields.
Mark every unverified value with data-ph="NAME". Any section must be removable without
breaking the page.

OUTPUT
1. Full page, desktop and mobile. 2. Section map with field list. 3. Asset list with
briefs. 4. List of every placeholder still to be filled.
```

## Before the prompt leaves
- Every line of `[[PRODUCT_DATA]]` has a fact id of class FACT.
- No block was filled without facts; dropped blocks are listed for the owner.
- The banned list includes the category rules (`claims-compliance-beauty` for beauty and wellness).
- The reference is named for structure only.
