---
name: pdp-theme-section
description: Build a Homefy product page as ONE self-contained Shopify theme section (sections/{slug}-pdp.liquid plus a one-line product template) in the gold-reference shape - real store data wired (price, compare-at, variants, cart), every unproven value a section setting with a blank-guard, reviews as blocks, the 15-block master order, responsive, sticky buy bar, reduced-motion. The agent produces the file; the executor writes it to a DRAFT theme; the owner publishes. Use when the Page Builder (A4) turns an approved CopyDoc, facts and image kit into the live product page.
---

# Build the product page as a theme section

The page deliverable is a theme product section, not a description (ADR-064). Gold reference: theme
"WAREHOUSE + 5 pages", `sections/curlify-pdp.liquid`. Read `knowledge/frameworks/pdp-theme-section.md` and
`knowledge/frameworks/pdp-design-master.md` first.

## Inputs
Approved CopyDoc (copy per block, each line tied to fact ids), the verified facts (A1), the image kit (A6 / the
owner), the offer and guarantee state (`offers/active.yaml`, `brand/guarantee.md`), the shipping and returns
policy. The product handle gives the slug.

## Steps
1. **Classify what the page can honestly show.** For each would-be value (rating, reviews, guarantee, delivery,
   specs, compare-at), decide: confirmed fact → render it; not confirmed → a section setting with `"default": ""`
   and a blank-guard so it is hidden. Never a sample value that shows.
2. **Lay out the 15 blocks** of the master, dropping any block with no real content. Keep the gold's scoping:
   one wrapper class, one `<style>` block, one Google Fonts link.
3. **Wire store data**: `product.selected_or_first_available_variant` for price and options; `compare_at_price`
   and the saving only inside `{%- if cur.compare_at_price > cur.price -%}`; variant swatches with `v.id`; the
   variant grid and picker only when `product.variants.size > 1`; add-to-cart via `/cart/add.js`.
4. **Media**: product-specific art by theme asset filename with an `image_picker` override; list every asset the
   section needs (hero loop, lifestyle, per-colour shots, step clips) as `missing_assets` so the executor uploads
   them. Never hot-link a generator URL.
5. **Write the schema**: offer lines, facts, optional image overrides, and a `review` block (`limit` 6). Setting
   ids follow the product's own facts.
6. **Responsive and motion** as the gold: fluid `clamp()`, auto-fit grids, sticky desktop buy box, phone sticky
   bar, scroll-snap gallery, `data-reveal`/`data-stagger` turned off under `prefers-reduced-motion`, `aria-label`s,
   44px targets, lazy images.
7. **Hand off**: the section file + the one-line template + the asset list. The executor writes them to a
   DUPLICATED draft theme (never the live theme, INV-001); the owner previews at 390 and 1440 px and publishes.

## Never
- Never write to the live theme or hold theme-write credentials (INV-001): produce the file; the executor writes
  the draft; the owner publishes.
- Never a sample rating, review, guarantee, delivery time or spec that shows: unproven = empty and hidden
  (C1, C2, `urgency-truth-check`, `delivery-promise-check`).
- Never a compare-at saving without a real former price; never invented urgency or a countdown.
- Never copy a competitor's markup, image, text or CSS: the design is ours (`ip-terms`).

## Checklist
- [ ] One `sections/{slug}-pdp.liquid` + a one-line `templates/product.{slug}.liquid`
- [ ] Price, compare-at, variants and cart read from the store, not typed
- [ ] Every unproven value is a setting with `default: ""` and a blank-guard (hidden)
- [ ] No sample guarantee, delivery, rating, review or spec left showing
- [ ] Reviews as `review` blocks; variant grid only when more than one variant
- [ ] Every product-specific asset listed for the executor to upload
- [ ] Responsive at 390 and 1440 px, sticky buy bar, reduced-motion honoured, one `h1`
- [ ] Handed to the executor for a DRAFT theme; the owner publishes
