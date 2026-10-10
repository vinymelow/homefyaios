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

## Mandatory sections, mobile order
1. promise — headline (h2) + subheadline (p)
2. visual_proof — one in-scale or in-use image/GIF (from media list); else missing_assets
3. benefits — 3-6 items
4. how_it_works — 3 steps (if the product has a use process)
5. specs — table, FACT items only
6. shipping_returns — shipping line + returns summary
7. faq — 3-8 Q&A (ai-discovery-faq completes it)
8. guarantee — only if brand/guarantee.md has one

Order by awareness: problem-aware keeps the order above. Product-aware and most-aware:
move specs and shipping_returns right after promise; visual_proof after them.

## Component library (the only markup allowed)
Use exactly these patterns. Allowed tags: h2, h3, p, strong, em, ul, ol, li, table,
thead, tbody, tr, th, td, img, div, span, details, summary, br. Allowed attributes:
class (hf-* only), src (Shopify CDN only: cdn.shopify.com), alt, width, height,
loading="lazy", style (only the values shown below).

```html
<!-- promise -->
<div class="hf-promise">
  <h2>{headline}</h2>
  <p>{subheadline}</p>
</div>

<!-- visual_proof -->
<div class="hf-proof">
  <img src="https://cdn.shopify.com/..." alt="{alt}" width="800" height="800" loading="lazy" style="width:100%;height:auto;">
  <p><em>{caption: what the image proves, e.g. "Shown on a 12 in deep fridge shelf"}</em></p>
</div>

<!-- benefits -->
<div class="hf-benefits">
  <h3>Why you'll like it</h3>
  <ul>
    <li><strong>{outcome}</strong> — {fact}</li>
  </ul>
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
  <p>{returns summary from returns_policy.md}</p>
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
1. Read awareness level from CopyDoc.strategy; set the order.
2. Fill each component from CopyDoc and facts. Escape &, <, > in text.
3. Pick the visual_proof image: in-use or in-scale first; packshot only if nothing
   else; if neither exists, omit the image, keep the caption out, add missing_assets.
4. Alt text for each image (alt-text skill).
5. FAQ: CopyDoc FAQ + ai-discovery-faq additions, max 8, dedupe.
6. Validate (validate_html in the app; this self-check in manual mode):
   - no tag or attribute outside the allowed list; no `<script>`, `<style>`,
     `<iframe>`, `<form>`, `on*=` attributes, `javascript:` URLs
   - every img has alt, width, height, and a cdn.shopify.com src
   - size under 60 KB
   - no text promising urgency, stock levels, or delivery not in the policy
   - every heading level is h2/h3 only (the theme's product title is the h1)
   - renders at 375 px with no horizontal scroll (tables have ≤ 2 columns)
7. Report bytes and the validation result.

## Checklist
- [ ] All mandatory sections present, in the right order for the level
- [ ] Only allowed tags, attributes and CDN images
- [ ] Specs only FACT rows with units
- [ ] Shipping text from policy, slowest range
- [ ] Under 60 KB; h2/h3 only; ≤ 2-column tables
- [ ] missing_assets filled when proof media is missing
