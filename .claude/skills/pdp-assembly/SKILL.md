---
name: pdp-assembly
description: Assemble a Homefy product description HTML (Shopify descriptionHtml inside the WAREHOUSE theme rich-text area) from approved components in mobile-first order by awareness level - promise, visual proof in scale, benefits, how it works, specs, shipping and returns, FAQ, guarantee - as a sequence of answers to the buyer's questions, with short text, sourced trust signals and a report of what the theme lacks, and self-validate it. Use for every product page the Page Builder produces.
---

# PDP assembly

## Why this order (summarized from Baymard Institute research, in our words)
Most product pages are mediocre or worse on mobile. Many shoppers start with the
gallery and try to judge real size from photos; many sites never show the product in
scale; most shoppers look for shipping and returns on the product page itself. The
neglected parts — specs, shipping, returns, reviews — are where pages fail. So every
Homefy page has these sections, and the description repeats the critical facts as
text even though the theme shows the gallery above it.

## The description is a sequence of answers
The essentials must show early: the more a person scrolls, the less likely they buy,
and most people read one or two sentences. So each block answers one question the
buyer asks, in the order they ask it (`knowledge/frameworks/pdp-structure.md`):

| Buyer question | Section |
| --- | --- |
| What is it and why should I care? | promise |
| Does it really work? What does it look like in real life? | visual_proof |
| Why use it? | benefits |
| How do I use it? | how_it_works |
| What size, what materials, what is in the box? | specs |
| When does it arrive? Can I return it? | shipping_returns |
| What about my remaining doubts? | faq |
| What if I do not like it? | guarantee |

"Did other people like it?" (reviews) and "what else matches?" (related products)
are answered by the theme and its apps, never by the description. "Who is the brand?"
has no section until the owner writes a mission.

## Sections
Required (the validator rejects the page without them): promise, benefits, specs,
shipping_returns, faq. Optional, only when the input exists: visual_proof (a Shopify
CDN image), how_it_works (the CopyDoc has steps), guarantee (the guarantee is active).
Each section appears once.

Two orders exist, chosen by CopyDoc.strategy.awareness; no other order passes:
- unaware, problem_aware, solution_aware: promise → visual_proof → benefits →
  how_it_works → specs → shipping_returns → faq → guarantee
- product_aware, most_aware: promise → specs → shipping_returns → visual_proof →
  benefits → how_it_works → faq → guarantee

## Where each CopyDoc field goes
| CopyDoc field | Goes to |
| --- | --- |
| page.headline, page.subheadline | promise (the h2 and the p) |
| page.benefits (3-6) | benefits, one li each, text unchanged; split at the dash into strong + rest when the line has one |
| page.use_cases | one p after the list inside the benefits section: "Works well for: a, b, c." Omit when empty |
| page.how_it_works | how_it_works, one li per step; omit the section when empty |
| page.objections | faq: question = the objection as a question, answer = the answer, unchanged |
| page.faq | faq, in the CopyDoc order |
| page.shipping_line | shipping_returns, first p, unchanged |
| page.guarantee_line | guarantee, only when get_returns_policy says guaranteeActive |
| page.cta, seo, ad_blocks, strategy, visual_blueprint | not in the description (the theme has the button; SEO is stored apart) |
| FACT facts | specs, one row per fact that helps a buyer decide: size, weight, capacity, material, power, what is in the box, color/variant. Plain labels |

FAQ budget (3 to 8 questions in total), filled in this order until 8: CopyDoc faq;
objections not already answered there; ai-discovery-faq questions answered by a FACT;
"How long does shipping take?" only when the supplier range is measured (answer = the
shipping line); "Can I return it?" only when the returns policy is defined. Drop
near-duplicates; keep the earlier one.

## Text limits (the validator checks them)
- Promise: the paragraph under the h2 has at most 2 sentences and 35 words. It is the
  CopyDoc subheadline, unchanged. Longer than that is `PROMISE_TOO_LONG`: you cannot
  fix it (cutting is rewriting). Return the page with the error and one self_check
  line: "promise too long: subheadline goes back to the copywriter".
- No paragraph (`<p>`) with more than 3 sentences, anywhere. `PARAGRAPH_TOO_LONG` is
  yours to fix: split the same words, in the same order, into two or more `<p>` inside
  the same component (a long FAQ answer becomes two `<p>` inside its `<details>`; a
  long guarantee text becomes two `<p>`). Never drop or reword a sentence.
- Lists for benefits and steps, a table for specifications: never running text.
- The fixed h3 titles of the components are the answers a skimming reader looks for.
  Keep them as the library has them.

## Never inside the description
A buy button or link, the price, a countdown, a carousel, stars or a rating, a review
count, a trust badge. They belong to the theme and its apps, or are forbidden. A seal,
award, certification or test claim enters only as plain text and only when a FACT
points to the supplier's document; no such fact, leave it out and say so in
self_check. When the owner asks for one of these, do not build it: report it in
`theme_gaps`.

## What the theme lacks: theme_gaps
`get_theme_spec` returns `storefront`: the owner's checklist of the theme. For each
item with status `missing`, write one `theme_gaps` entry:
`{"missing": "<short English name>", "class_mistake": <the item's classMistake>, "effect": "<uma frase curta em português: o que o comprador perde>"}`.
- status `unknown`: not a gap. One self_check line: "theme checklist: N items not
  checked by the owner yet".
- status `ok`: nothing to report.
- An owner request that belongs to the theme (price in the text, a buy button, stars):
  one entry with `class_mistake` null when no checklist item matches, and the effect
  saying where it lives ("O preço vive no tema; repetido na descrição fica errado na
  próxima mudança de preço.").
- Never guess a gap, and never compensate for one inside the description.

## How the page is built: render_page
In the app, the markup and the look (colors, cards, image frames, spec table, FAQ
cards) are written by the render_page tool, never by hand. You pass the content; it
returns the html and the validator's report. The library below is the STRUCTURE each
section has (classes, tags, what goes where); it is what the validator checks and what
render_page produces, with inline styles added. In manual mode, with no render_page,
write the structure below exactly; the owner's theme or Claude Code adds no style, so
the page will look plain: say so in self_check.

## The look and what feeds it
The opening block is dark: the promise, up to 4 number tiles (highlights) and the
product image (hero) inside it. Highlights are FACT numbers only (value and unit
exactly as the fact has them); a number no FACT supports is never a tile. Photos come
next (one alone is full width; two sit side by side; three = one large and two side
by side), then benefit cards, steps, the specification table, the box image, shipping
and returns, and the questions. A guarantee, when allowed, is a dark block.

## Component library (the only markup allowed)
Use exactly these patterns (list_components returns the same ones). Tags you need:
div, h2, h3, p, strong, em, ul, ol, li, table, tbody, tr, th, td, img, details,
summary. Attributes: class (the hf-* component classes only), on img src (https on
cdn.shopify.com only), alt (never empty), width, height, loading="lazy", and style only
with the values shown below. The top level of the page holds only these divs: no
loose text, no other wrapper.

```html
<!-- promise -->
<div class="hf-promise">
  <h2>{headline}</h2>
  <p>{subheadline}</p>
</div>

<!-- visual_proof -->
<div class="hf-proof">
  <img src="https://cdn.shopify.com/..." alt="{alt}" width="800" height="800" loading="lazy" style="width:100%;height:auto;">
  <p><em>{caption: what the image shows, e.g. "Shown on a fridge shelf"}</em></p>
</div>

<!-- benefits -->
<div class="hf-benefits">
  <h3>Why you'll like it</h3>
  <ul>
    <li><strong>{outcome}</strong> — {fact}</li>
  </ul>
  <p>Works well for: {use case}, {use case}.</p>
</div>

<!-- how_it_works -->
<div class="hf-steps">
  <h3>How it works</h3>
  <ol>
    <li>{step 1}</li><li>{step 2}</li><li>{step 3}</li>
  </ol>
</div>

<!-- specs -->
<div class="hf-specs">
  <h3>Specifications</h3>
  <table style="width:100%;border-collapse:collapse;">
    <tbody>
      <tr><th style="text-align:left;padding:6px 8px;">Size</th><td style="padding:6px 8px;">12.6 x 4.3 x 3.1 in (32 x 11 x 8 cm)</td></tr>
    </tbody>
  </table>
</div>

<!-- shipping_returns -->
<div class="hf-ship">
  <h3>Shipping and returns</h3>
  <p>{shipping_line}</p>
  <p>{returns line}</p>
</div>

<!-- faq -->
<div class="hf-faq">
  <h3>Questions</h3>
  <details><summary>{question}</summary><p>{answer}</p></details>
</div>

<!-- guarantee -->
<div class="hf-guarantee">
  <h3>{guarantee title}</h3>
  <p>{guarantee text from guarantee.md}</p>
</div>
```

## Steps
1. Read CopyDoc.strategy.awareness; set the order.
2. Fill each component from the CopyDoc and the facts with the map above. Escape &, <
   and > in text. Do not reword the copy.
3. Specs: FACT rows only (never INFERENCE, CLAIM or UNVERIFIED), value and unit exactly
   as the fact has them. No FACT for a row = no row. Fewer than two rows: say so in
   self_check (the page will read thin). A FACT that holds a chart with more than two
   columns (sizes by variant, for example) is never dropped and never becomes a wide
   table: write one row per variant, the variant as the label and its values joined
   in the value cell ("Size S" | "10 x 4 x 3 in, holds 8 lb"), every number exactly
   as the fact has it.
4. Visual proof (up to 3 images, each in its own frame with its caption; the box image
   goes under the specifications): an image from the Shopify CDN showing the product in use or in scale
   first; a packshot only if nothing else. An image generated from the real product
   photo counts like any other once it is on the Shopify CDN. Never use an image
   with a third-party logo, text inside it or a number no FACT supports. No such image: leave the whole section out
   (no caption, no placeholder) and add missing_assets. With only a packshot, place it
   and still ask for the in-use image in missing_assets. The caption says what the
   image shows, never a claim. A short video of the product in use is the strongest
   proof, but it lives in the product gallery (the library has no video component):
   when none is known to exist, ask for it in missing_assets ("Short video of the
   product in use, for the product gallery").
5. Alt text for each image (alt-text skill). Every img needs a non-empty alt.
6. Returns line: "Easy returns: {windowDays} days from delivery." when the returns
   policy is defined; otherwise "See our returns policy for details."
7. FAQ by the budget above (ai-discovery-faq skill).
8. Validate (validate_html in the app, with the awareness; this self-check in manual
   mode) and repeat until it passes:
   - no tag or attribute outside the allowed list; no `<script>`, `<style>`,
     `<iframe>`, `<form>`, `on*=` attributes, `javascript:` URLs
   - every img has alt, width, height, loading="lazy" and a cdn.shopify.com src
   - size under 60 KB
   - 3-6 benefit items; 3-8 questions, each a details with one summary
   - exactly one h2 (in promise); other headings are h3 (the theme's title is the h1)
   - tables have at most 2 columns (375 px with no horizontal scroll); a specification
     with more columns becomes rows of label and value
   - the promise paragraph has at most 2 sentences and 35 words; no paragraph has more
     than 3 sentences
   - no buy button, price, countdown, carousel, stars, rating or unsourced seal
   - no text promising urgency, stock levels, or delivery not in the policy
9. Fill theme_gaps from get_theme_spec.storefront and from the owner's requests that
   belong to the theme.
10. Report bytes, sections and the validation result as validate_html returned them.

## Validator error codes (what to fix)
SECTION_MISSING, SECTION_DUPLICATED, SECTIONS_ORDER, CONTENT_OUTSIDE_SECTION,
PROMISE_HEADING, BENEFITS_COUNT, FAQ_COUNT, FAQ_SUMMARY, TABLE_COLUMNS,
IMAGE_SRC_INVALID, IMAGE_ALT_MISSING, IMAGE_SIZE_MISSING, IMAGE_NOT_LAZY,
TAG_NOT_ALLOWED, HEADING_LEVEL, ATTRIBUTE_NOT_ALLOWED, CLASS_NOT_ALLOWED,
STYLE_NOT_ALLOWED, SIZE_OVER_LIMIT, EMPTY, PROMISE_TOO_LONG, PARAGRAPH_TOO_LONG.
BENEFITS_COUNT or FAQ_COUNT caused by the CopyDoc itself (too few items) cannot be
fixed by inventing items, and PROMISE_TOO_LONG cannot be fixed by cutting: report it.

## Checklist
- [ ] Required sections present, each once, in the order for the awareness level
- [ ] Every CopyDoc line placed unchanged; objections and use cases placed as mapped
- [ ] Only allowed tags, attributes and CDN images; nothing outside the hf-* divs
- [ ] Specs only FACT rows with units, numbers exactly as the facts
- [ ] Shipping line unchanged; returns line and guarantee only as the tools allow
- [ ] Under 60 KB; one h2; ≤ 2-column tables; validate_html passed
- [ ] Promise ≤ 2 sentences and 35 words (or reported); no paragraph over 3 sentences
- [ ] No button, price, countdown, carousel, stars or seal without a FACT document
- [ ] missing_assets filled when proof media is missing
- [ ] theme_gaps: one entry per "missing" checklist item and per owner request that
      belongs to the theme; none guessed
