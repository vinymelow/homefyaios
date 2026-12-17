# Product page as a Shopify theme section (the gold pattern, A4's deliverable)

Loaded by: A4 · Decision: ADR-064 (chosen: the agent produces the section; the executor writes it to a DRAFT
theme; the owner publishes). Gold reference (live): theme **"WAREHOUSE + 5 pages"**, file
`sections/curlify-pdp.liquid`, assigned by `templates/product.curlify.liquid`. Seven pages already exist in that
shape (curlify, liftpro, mixerpro, musclefy, pedify, sleepfy, vacuum); none is wired to a real catalogue product
yet — they are the design turned into sections.

The product page is no longer a description inside a rich-text box. It is ONE self-contained theme section that
replaces the whole product body. This supersedes the "description only / never theme sections" parts of the A4
formation (ADR-060/061); the design-prompt indirection (ADR-063) stays available but is not required.

## The shape (what A4 produces)
- **One file** `sections/{slug}-pdp.liquid`, plus a one-line template `templates/product.{slug}.liquid`:
  `{% section '{slug}-pdp' %}` (then the theme's review app line, as the gold does). The slug is the product handle.
- Everything scoped under one wrapper class (`.cf` in the gold) so the section's CSS never leaks into the theme.
- Fonts via one Google Fonts `<link>` at the top. Styles in one `<style>` block, scoped to the wrapper.
- A trailing `{% schema %}` with the editable settings and the review block.

## Wire real store data — never type what the store already knows
From the gold, verbatim pattern:
```liquid
{%- liquid
  assign cur = product.selected_or_first_available_variant
  assign opt = product.options_with_values | first
  assign save = cur.compare_at_price | minus: cur.price | times: 100.0 | divided_by: cur.compare_at_price | round
-%}
```
- Price: `{{ cur.price | money }}`. Compare-at and the saving show ONLY when real:
  `{%- if cur.compare_at_price > cur.price -%}… {{ cur.compare_at_price | money_without_trailing_zeros }} … Save {{ save }}% …{%- endif -%}`.
- Variants: loop `product.variants`, each swatch carries the real `data-vid="{{ v.id }}"`; the picker and the
  "Pick your finish" grid render only when `product.variants.size > 1`.
- Add to cart: a plain button, JS posts to `/cart/add.js` with `cur.id` and the quantity, then goes to `/cart`.
- Product media that the store holds is read from `product`; product-specific art (hero loop, lifestyle, shots)
  is referenced by **theme asset filename** (`'curlify-hero-loop.mp4' | file_url`, `'curlify-shot-white.png' |
  file_img_url: '1000x'`) with an `image_picker` override per colour. Those asset files are uploaded to the theme
  (executor/owner), never hot-linked from a generator.

## Placeholders = section settings with a blank-guard (the honesty rule)
Every value that is not a verified product fact is a `section.settings.*` field, and the markup GUARDS it so an
empty field disappears instead of showing a sample:
```liquid
{%- if section.settings.rating != blank -%} … {{ section.settings.rating }} … {%- endif -%}
```
**The rule A4 must follow (stricter than the gold today):** a field whose value is not a confirmed fact gets
`"default": ""` (empty) and a blank-guard, so it is hidden until real data is entered. The current gold has
sample DEFAULTS that SHOW (guarantee "30-day money-back guarantee", delivery "arrives in 8–15 business days",
run time "up to 60 minutes", dimensions, weight, heat ranges). Those are placeholders-that-show and must be
emptied or filled with real, sourced values before the page is live (C1, C2, `urgency-truth-check`,
`delivery-promise-check`). rating, review_count and topup are already correct (empty = hidden).

## The schema (gold, verbatim — copy this shape per product)
```json
{% schema %}
{
  "name": "Curlify page",
  "settings": [
    {"type":"header","content":"Offer lines"},
    {"type":"text","id":"shipping","label":"Shipping promise","default":"Free tracked shipping"},
    {"type":"text","id":"delivery","label":"Delivery time (buy box)","default":"arrives in 8–15 business days"},
    {"type":"text","id":"delivery_faq","label":"Delivery time (FAQ)","default":"delivered in 8–15 business days"},
    {"type":"text","id":"guarantee","label":"Guarantee (short)","default":"30-day money-back guarantee"},
    {"type":"text","id":"guarantee_long","label":"Guarantee (sentence)","default":"Every Curlify comes with a 30-day money-back guarantee."},
    {"type":"text","id":"support_email","label":"Support email (empty = store email)"},
    {"type":"text","id":"rating","label":"Rating, e.g. 4.8 (empty = hidden)"},
    {"type":"text","id":"review_count","label":"Review count, e.g. 1,284 reviews"},
    {"type":"header","content":"Facts"},
    {"type":"text","id":"run_time","label":"Run time (sentence)","default":"up to 60 minutes of curling"},
    {"type":"text","id":"run_time_spec","label":"Run time (spec)","default":"Up to 60 min"},
    {"type":"text","id":"dimensions","label":"Dimensions (spec)","default":"19 × 6.5 × 6.5 cm"},
    {"type":"text","id":"dimensions_short","label":"Dimensions (sentence)","default":"19 cm tall"},
    {"type":"text","id":"weight","label":"Weight","default":"420 g"},
    {"type":"text","id":"topup","label":"Phone top-up note (empty = hidden)","default":"In a pinch, it can top up your phone too."},
    {"type":"text","id":"heat_fine","label":"Heat: fine hair","default":"150–160°C"},
    {"type":"text","id":"heat_normal","label":"Heat: normal hair","default":"170–180°C"},
    {"type":"text","id":"heat_thick","label":"Heat: thick hair","default":"190–200°C"},
    {"type":"header","content":"Colour product shots (optional overrides)"},
    {"type":"image_picker","id":"shot_1","label":"White shot (1:1)"},
    {"type":"image_picker","id":"shot_2","label":"Black shot (1:1)"},
    {"type":"image_picker","id":"shot_3","label":"Rosé shot (1:1)"}
  ],
  "blocks": [
    {"type":"review","name":"Review","limit":6,"settings":[
      {"type":"text","id":"name","label":"Customer name","default":"Name"},
      {"type":"textarea","id":"text","label":"Review text"}
    ]}
  ]
}
{% endschema %}
```
Per product the setting ids change with the facts (a massage gun has force/speeds/noise, not heat), but the
shape is the same: offer lines, facts, optional image overrides; reviews as a `review` block (`limit` 6).

## The 15 blocks follow the master
The section's body is the 15-block order of `pdp-design-master.md` (ticker, hero+buy, trust bar, problem,
how-it-works + feature cards, product guide, social proof, without/with + big figure, use case, variants,
box+specs, guarantee+FAQ, final CTA). A block with no real content is dropped. Reviews and the variant grid are
already conditional in the gold (`section.blocks.size > 0`, `product.variants.size > 1`).

## Responsive, motion, accessibility (as the gold)
Fluid `clamp()` sizes and `auto-fit` grids (so most of the page is width-agnostic), sticky buy box on desktop
(`position:static` under 768px), a phone sticky buy bar, gallery with scroll-snap + dots/thumbs, `data-reveal`
/ `data-stagger` entrance animations disabled under `@media (prefers-reduced-motion:reduce)`, `aria-label`s,
44px tap targets, `loading="lazy"` on below-the-fold images, `preload="metadata"` on video.

**The gallery copies Dawn: native scroll-snap, `touch-action:pan-x pan-y`, no nested scroller (owner reports, 2026-12-01 to
12-05).** Shopify's own theme (Dawn, `assets/component-slider.css`) builds the product gallery as a plain
`overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch` strip and sets NO `touch-action`.
Our earlier tries failed the owner on the iPhone: first `touch-action:pan-y` plus a JS pointer drag (kills the native
momentum and snap), then `touch-action:pan-x` (a gesture that starts slightly vertical is dropped; 1 in 4 gestures at
37° died in the emulator), then `pan-x pan-y` with `.vc{overflow-x:hidden}` around the strip. That `overflow-x:hidden`
makes the whole section a nested scroll container, a known cause of heavy horizontal swipes in iOS Safari. The strip
now has `overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain`,
slides have `scroll-snap-align:start;scroll-snap-stop:always`, and the section root uses `overflow-x:hidden;overflow-x:clip`
(clip does not create a scroller; the first declaration is the fallback for old Safari). The strip has `touch-action:pan-x pan-y`: never `pan-x` alone. With `pan-x` the owner could not scroll the page down by dragging on the photo (owner report, 2026-12-05); `pan-x pan-y` keeps both axes and the browser locks one per gesture.
Add the affordances big stores have, so no one depends on a perfect swipe: round prev/next buttons over the image
(44 px, `disabled` at the ends), a `1 / N` counter and the dots. A vertical drag that starts on the gallery scrolls
the page (the browser picks the axis from the finger direction). Chromium cannot reproduce iPhone feel: test sideways
flicks of 70 to 100 px (straight and 20 to 37° tilted, both directions), a vertical drag started on the gallery,
and the arrows; and say that real-iPhone confirmation is the owner's.

**FAQ accordions collapse with `max-height`, not with `grid-template-rows:0fr` (owner report, 2026-12-01).** On the
owner's iPhone every FAQ item had a large empty space under it. The grid trick measured correctly in Chromium (closed
item 65 px) but left space in the phone browser. The answer panel now has `max-height:0;overflow:hidden;visibility:hidden`
when closed; a small `faqSync()` sets `max-height` to the panel's `scrollHeight` for the open item (and again on
resize). Check it by measuring every `.faq` height closed (button only) and open (button + text), never by eye on desktop.

**The base theme's `.faq` class adds 70 px under every item (owner report, 2026-12-02).** `assets/theme.css` styles
the FAQ wrapper with `.faq { margin: 40px 0 70px }`. Our per-question `.faq` takes that margin, so a closed item
measured 65 px tall plus 70 px of empty space. The fix is in each section: `.vc .faq{margin:0}` (higher specificity
than the theme's class). Measure `getComputedStyle(.faq).marginBottom` on a live page: it must be `0px`. Any class name
we reuse from the base theme (`.faq`, `.feats`, `.strip`) must be checked against `assets/theme.css` first.

## Who writes it (INV-001)
A4 PRODUCES the section file as an artifact. It NEVER writes to the live theme. The executor writes it, and the
new product template, to a **duplicated draft** theme (as we did for Musclefy). The owner previews at 390 and
1440 px and publishes. Nothing reaches a customer without the owner, and no agent holds theme-write credentials.

## Before a page goes live
- Every setting that is not a confirmed fact is empty (hidden) or filled with a real, sourced value — no sample
  guarantee, delivery time, rating, review or spec.
- Compare-at price is a real former price (`urgency-truth-check`).
- All product-specific media uploaded to the theme; no generator hot-links.
- Checked at 390 and 1440 px: no sideways scroll, cart works, one `h1`.
