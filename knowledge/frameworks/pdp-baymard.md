# Product page essentials (Baymard Institute, summarized)

Loaded by: A4, A5 · Written in our words · Sources: Baymard Institute, "Current state
of e-commerce product page UX"; Pobo summary of Baymard mobile findings.

## What the research shows (in our words)
- Most e-commerce product pages perform mediocre or worse, especially on mobile.
- More than half of users start by looking at the image gallery, and they try to
  judge the real size from photos; many sites (Baymard reports 37% in its benchmark)
  never show the product in scale.
- Most users look for shipping and returns information on the product page itself.
- The weak spots are the unglamorous parts: specifications, shipping, returns,
  reviews.

## Homefy components (description HTML, mobile order)
Always present: 1, 3, 5, 6 and 7. The other three only when their input exists; a
missing one is reported (missing_assets), never faked.
1. Promise (headline + subheadline) — same promise as the ad
2. Visual proof in scale (in-use or in-hand image/GIF), when the product has such an
   image on the Shopify CDN
3. Benefits (3-6)
4. How it works (3 steps, if there is a use process)
5. Specifications table (facts, inches + cm)
6. Shipping and returns (slowest range of the supplier, or no number when the
   supplier has no measured range; return window only if the policy defines it)
7. FAQ (3-8, including top objections)
8. Guarantee (only if real)
For buyers who already know the product (product-aware, most-aware) 5 and 6 move up,
right after the promise.

## Also on the page (theme, not description)
Gallery with in-scale image near the start; price and variant selector; reviews (real);
add to cart visible without scrolling on mobile.

## Mobile checks
375 px wide with no horizontal scroll; tables ≤ 2 columns; tap targets ≥ 44 px (theme);
no text inside images; images lazy-loaded with width/height set.
