# Product page design master (v1, approved by the owner on 2026-11-16)

Loaded by: A3, A4 · Source: the Curlify page the owner built with a design prompt in Claude Design and approved
("queremos que atue assim"). The source file is `docs/formacoes/referencias/curlify-pdp-aprovada-2026-11-16.template.html`.
Decision: ADR-063. This is the visual layer of a product page from now on. It lives in the theme template, not in
the description field. The description stays short and factual (`pdp-template.md`).

## The 15 blocks (each one independent and removable)
| # | Block id | What it holds | Source of each field |
| --- | --- | --- | --- |
| 1 | `ticker` | Looping line: shipping promise, guarantee, secure checkout | Policy data. A promise that is not real is left out |
| 2 | `header` | Logo, short nav, cart. Sticky, shrinks on scroll | Theme |
| 3 | `hero-buy-module` | Gallery (first slide = loop video), rating row, eyebrow, headline, one-line benefit, price, compare-at, saving tag, colour swatches, quantity, add to cart, three reassurance lines | Store data (price, variants, media) + CopyDoc (headline, benefit) + policy |
| 4 | `trust-bar` | Four icon + label facts | Four FACT ids |
| 5 | `problem` | Wide lifestyle image + headline + two short paragraphs | CopyDoc; image kit |
| 6 | `how-it-works` | Three steps, each with a clip or photo; then five feature cards (swipe on phones) | FACTs + CopyDoc |
| 7 | `product-guide` | One simple guide card in three columns (for Curlify: heat by hair type) | FACTs only. No guide fact = no block |
| 8 | `social-proof` | Review cards and three vertical video tiles | **Real reviews and real customer media only.** Empty = the whole block is hidden |
| 9 | `without-with` | Two lists side by side, then one oversized figure with a caption, then a button | CopyDoc; the figure is a FACT |
| 10 | `use-case` | Split image and text for the main use context (for Curlify: on the go) | FACTs + image kit |
| 11 | `variants` | One large tile per colour; a tap selects the variant | Store variants and their media |
| 12 | `box-and-specs` | What is in the box + specification table | FACTs |
| 13 | `guarantee-faq` | Guarantee band + FAQ accordion, one item open at a time | Guarantee only if ACTIVE; FAQ from facts and policy |
| 14 | `final-cta` | Product image, short headline, price, add to cart | Store data + CopyDoc |
| 15 | `footer` | Policies, one support contact, payment icons, newsletter | Theme and policy |
| + | `sticky-bar` | Phone bar with thumbnail, colour, price, add to cart; appears when the hero button leaves the screen | Store data. Skip when the theme already has one |

## Look (tokens of the approved page; the accent and fonts change per product, the system does not)
- Base cream `#FAF6F0`, soft panels `#F3ECE2` and `#F4E4E1`, lines `#E9DFD3`, text `#2F2B2A`, muted `#6E6662`, one accent
  taken from a product variant (Curlify: rosé `#9A5A62`). Dark band `#2F2B2A` for the final call.
- Serif for headlines (Cormorant Garamond), clean sans for body and controls (DM Sans). Corner radius 16 px, pills 999 px,
  soft shadows, large photographs, generous white space. Section padding `clamp(56px, 8vw, 112px)`.
- No sale graphics, no red urgency badges, no seasonal banner on top of the page.

## Motion
Scroll reveal: fade up 24 px, 500 ms ease-out, once, children stagger 80 ms. Ticker: linear loop about 36 s, pauses on
hover or touch. Gallery: swipe with snap, cross-fade on colour change. Clips play muted when half in view. The big figure
scales in. Accordions animate height. Sticky header shrinks from 76 to 58 px. Everything honours `prefers-reduced-motion`.

## Placeholder protocol (the rule that keeps the page honest)
Every value that is not a verified fact carries a marker (`data-ph="NAME"`) and shows with a dashed underline in review
mode. The approved test page still holds SAMPLE values under these markers: `RATING` and `REVIEWS[]` (a 4.8 rating,
1,284 reviews and three named reviews are samples, not customers), `SHIPPING_PROMISE`, `GUARANTEE`, `RUN_TIME`,
`CURL_TIME_CLAIM`, `HEAT_GUIDE`, `DIMENSIONS`, `WEIGHT`, `VERIFY` (phone top-up), `SUPPORT_EMAIL`, `PAYMENT_METHODS`.
**Before a page goes live every marker is either replaced by a real, sourced value or its element is removed.** A sample
review, rating, guarantee or delivery time never reaches a customer (C1, `urgency-truth-check`, `delivery-promise-check`).

## What changes per product and what never changes
- Changes: the product data, the accent colour, the copy inside each block, the image kit, block 7 (the guide) and
  block 10 (the use case), which exist only when the facts support them, and block 11 (only with variants).
- Never changes: the order, the block ids, the tokens system, the motion system, the placeholder protocol.

## Lessons from the first test (2026-11-16)
- The export is a script-driven page (a component runtime), not theme code. It is the DESIGN. Turning it into theme
  sections is a separate step (`clone-page-to-theme`, with our own page as the source).
- Conversion is lighter than it looks: 13 of the 15 blocks render the same markup at 390 px and at 1440 px (fluid
  sizes and auto-fit grids, inline styles). Only `header` and `hero-buy-module` change with the width through script,
  and those are the two that the theme and the store data replace anyway.
- The images in the test point at temporary image-tool addresses. Before any use they are uploaded to the store's Files.
- The compare-at price and the "Save 60%" tag need a real former price (`urgency-truth-check`).
- Product numbers came from the current store page, not from the supplier. A1 confirms them before they ship.
