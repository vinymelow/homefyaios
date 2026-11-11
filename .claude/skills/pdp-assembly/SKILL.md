---
name: pdp-assembly
description: Assemble a Homefy product description HTML (Shopify descriptionHtml inside the WAREHOUSE theme rich-text area) from approved components in mobile-first order by awareness level - promise, visual proof in scale, benefits, how it works, specs, shipping and returns, FAQ, guarantee - and self-validate it. Use for every product page the Page Builder produces.
---

# PDP assembly

## Why this order (summarized from Baymard Institute research, in our words)
Most product pages are mediocre or worse on mobile. Many shoppers start with the
gallery and try to judge real size from photos; many sites never show the product in
scale; most shoppers look for shipping and returns on the product page itself. The
neglected parts — specs, shipping, returns, reviews — are where pages fail. So every
Homefy page has these sections, and the description repeats the critical facts as
text even though the theme shows the gallery above it.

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
   self_check (the page will read thin).
4. Visual proof: an image from the Shopify CDN showing the product in use or in scale
   first; a packshot only if nothing else. No such image: leave the whole section out
   (no caption, no placeholder) and add missing_assets. The caption says what the image
   shows, never a claim.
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
   - tables have at most 2 columns (375 px with no horizontal scroll)
   - no text promising urgency, stock levels, or delivery not in the policy
9. Report bytes, sections and the validation result as validate_html returned them.

## Validator error codes (what to fix)
SECTION_MISSING, SECTION_DUPLICATED, SECTIONS_ORDER, CONTENT_OUTSIDE_SECTION,
PROMISE_HEADING, BENEFITS_COUNT, FAQ_COUNT, FAQ_SUMMARY, TABLE_COLUMNS,
IMAGE_SRC_INVALID, IMAGE_ALT_MISSING, IMAGE_SIZE_MISSING, IMAGE_NOT_LAZY,
TAG_NOT_ALLOWED, HEADING_LEVEL, ATTRIBUTE_NOT_ALLOWED, CLASS_NOT_ALLOWED,
STYLE_NOT_ALLOWED, SIZE_OVER_LIMIT, EMPTY. BENEFITS_COUNT or FAQ_COUNT caused by the
CopyDoc itself (too few items) cannot be fixed by inventing items: report it.

## Checklist
- [ ] Required sections present, each once, in the order for the awareness level
- [ ] Every CopyDoc line placed unchanged; objections and use cases placed as mapped
- [ ] Only allowed tags, attributes and CDN images; nothing outside the hf-* divs
- [ ] Specs only FACT rows with units, numbers exactly as the facts
- [ ] Shipping line unchanged; returns line and guarantee only as the tools allow
- [ ] Under 60 KB; one h2; ≤ 2-column tables; validate_html passed
- [ ] missing_assets filled when proof media is missing
