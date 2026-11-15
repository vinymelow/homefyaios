# Product page base (theme template v0): the order, the slots, the image kit

Loaded by: A3, A4, A6 · Built from a structural reading of one reference product page (a massage gun on an
OS 2.0 theme with page-builder sections), shared by the owner on 2026-11-15, plus the lesson in
`docs/formacoes/2026-11-15-aula-montar-a-loja.md`. This is OUR base: the structure and the rhythm are
borrowed as a pattern, every word, number, image and promise is ours. One base, many products: a new product
fills the slots, it does not redesign the page.

## The order (what the reference does, and the slot it becomes)
| # | Block | What it does for the buyer | Our slot (source) |
| --- | --- | --- | --- |
| 0 | Announcement bar | Shipping and returns in one line | Real shipping range and real return window from `shipping_policy.md`; no sale text without an active offer |
| 1 | Gallery | 6 to 8 photos in a fixed role order, thumbnails, one short loop video | Image kit (below); video only if made |
| 2 | Trust line | Rating and review count | **Only real reviews.** Today: leave the slot out |
| 3 | Title and one-line promise | The product and the one thing it does | CopyDoc headline; title from the product (Q-30) |
| 4 | Price block | Price, compare-at, instalments | Store data (Liquid); instalments only if the store offers them |
| 5 | Variant picker | Colour as swatches | Store variants |
| 6 | Buy button + three small lines | Guarantee, delivery, warranty under the button | Delivery from policy; guarantee and warranty **only if real** (none ACTIVE today) |
| 7 | Four numbered key facts | The four numbers that decide: power, speeds, noise, weight | Four FACT ids, one number each |
| 8 | "Pairs well" add-on | One tick-box upsell | Only a real second product (KIT_ONLY rule) |
| 9 | Short benefit list | What it helps with, in plain words | CopyDoc benefits; no body outcome claims |
| 10 | What is in the box | Reduces doubt | FACT list of contents |
| 11 | Three accordions | Delivery and warranty, guarantee, specifications | Policy text; spec table from facts |
| 12 | Comparison table | Us against "the average one" (never a brand) | Only numbers we can source for both columns; otherwise leave out |
| 13 | Proof strip | One big loop video, one proof sentence | Our video or lifestyle photo; sentence from a FACT |
| 14 | Spec stories | Pairs of a big number and a photo, one paragraph each | The 3 to 4 strongest FACTs, one block each |
| 15 | Feature cards | 4 slide cards: what the product gives everyone | CopyDoc use cases |
| 16 | Attachments or parts slider | One card per part with its use | Parts from the FACT list; use per part in plain words |
| 17 | Three "feel it" benefits | Immediate use, routine use, before and after activity | CopyDoc; no recovery or pain outcome (forbidden claims) |
| 18 | Peace-of-mind trio | Returns, warranty, support in three columns | Only what exists |
| 19 | Sticky buy bar | Name, colour, button; shows after the first screen on phones | Theme section, always |
| 20 | Newsletter and footer | Email capture | Existing theme footer |

## The image kit this order needs (8 roles, one per slot, all from the real product photo)
1. `hero_studio` product on a clean light ground (the one Shopify and ads thumbnails use)
2. `hero_dark` same product on a dark ground, high contrast
3. `in_hand_detail` a hand holding it, the control face visible (shows size and the real controls)
4. `in_use_body` the product at a muscle area, person cropped or from behind; never a face
5. `lifestyle_home` a person using it at home, wide room shot, natural light
6. `lifestyle_training` the same at a gym or mat scene
7. `parts_flatlay` all parts and the case laid out (feeds the box and parts blocks)
8. `scale_ref` product next to a familiar object for size

Rules: the real product reference in every image (drift check); no logo, no text in the picture (text goes
in HTML); people only as an AI presenter with the disclosure, never a real person's face or a minor.

## What we deliberately do not copy
Their numbers, their brand, their reviews (350,000 customers), their guarantee length, their "Black Friday"
banner, their photographs and videos, their wording. The structure above is a pattern that many stores share.

## Build order for the theme layer
Sticky buy bar first (phone), then the four key facts and the three small lines, then spec stories, then the
parts slider and comparison. One block at a time, on a draft copy of the theme, phone first (375 px).

## Lessons from the first theme build (Musclefy, draft theme, 2026-11-15)
- **Read the theme before building.** WAREHOUSE is a vintage (Online Store 1.0) theme: `product.liquid` plus a
  `product-template` section. A JSON alternate template (`product.hf-<name>.json`) still works: `product-template`
  is the main section, our sections go after it. Each template file holds its own content, so one product = one
  template file; the sections are the reusable base.
- **Copy the live settings of the main section** from `config/settings_data.json` into the new template's `main`
  settings. Without them the page differs from the live one (no rating row, no stock line, a payment button that
  overflows the page on desktop).
- **The theme already had a sticky buy bar on phones** (its own "Buy it now" bar). Our own was a duplicate and was
  removed. Check what the theme already does before adding a block.
- **Do not repeat the description.** The description (our HTML) already carried the four fact tiles and stories.
  Once a product uses the template, the description should shrink to factual text: short intro, spec table, box
  contents, FAQ. The template carries the visual layers.
- **Tooling.** `theme_bash` rate limits at about one call per minute (batch the work into few calls); the connector
  screenshot cuts at 8000 px, so check long pages with a browser on the store domain with `?preview_theme_id=`;
  lazy images load only after scrolling.
