# Product page template (v1) and the lessons that shaped it

Loaded by: A3, A4 · Owner: the store owner decides; every round of feedback becomes a line in the
diary below · Built from: the owner's training document of 2026-11-15 (pdp-structure.md) and the
real test on the Musclefy Massage Gun (ADR-061).

This is the one template every product page follows. The code (`packages/html/src/assemble.ts`,
tool `render_page`) draws it; this file says what the page needs and why. To change the look, change
the code and add a diary entry. To change what a page needs, change this file.

## The page, top to bottom
| # | Block | What it holds | Comes from |
| --- | --- | --- | --- |
| 1 | Opening (dark) | the promise (headline + subheadline), up to 4 number tiles, one studio image of the product alone | CopyDoc; FACT numbers; asset `hero_studio` |
| 2 | Stories (up to 3) | one photo, a short title, one line, no box | the 3 strongest benefits; one asset each |
| 3 | The rest of the benefits | ONE list with dividers (title + line per row) | the other benefits |
| 4 | How it works | numbered steps, number in a circle | CopyDoc steps (only if the product has a use process) |
| 5 | Specifications | zebra table, then the box photo | FACT rows; asset `box_flatlay` |
| 6 | Shipping and returns | the policy lines, short | policy tools |
| 7 | Questions | question list with dividers | CopyDoc FAQ, objections |
| 8 | Guarantee (dark) | only when the owner has defined a real one | guarantee.md |

The theme owns: gallery, title, price, button, stars, trust icons under the button.

## What each product needs before a page can be built
Content (from facts, never invented):
- Promise: a headline (≤ 80 characters) and a subheadline (1 or 2 sentences, ≤ 35 words).
- 2 to 4 number tiles: each a FACT with its number and unit (6 heads, 4 speeds, 12 V).
- 3 to 6 benefits, each as "title + one short line". The 3 strongest each get a photo.
- 3 use steps, when the product has a use process.
- At least 6 specification rows, each a FACT (size, weight, material, power, what is in the box).
- 5 to 8 questions with fact-backed answers (safety notes from the supplier belong here).
- The shipping and returns lines from the policy tools; a guarantee only if real.
A product with fewer than 3 supportable benefits or 6 facts is THIN_FACTS: the page waits for facts.

Image kit (5 images, generated from the real product photo, on the store's CDN before the page is built):
| Slot | What it shows | Rules |
| --- | --- | --- |
| `hero_studio` | the product alone, dark studio background, soft rim light in the product's accent color | no logo, no text, no hands |
| `story_use` | the product in use at home | no face needed; no before/after; no body result |
| `story_feature` | the one thing that sets it apart (here: the 6 heads in a row) | shapes exactly as the real product |
| `story_scale` | in a hand, to show real size | no text |
| `box_flatlay` | everything in the box, seen from above | only what the facts say is in the box |
Always: the image shows the product the customer receives. A logo on the real product that is missing
in the image is a decision for the owner, not for the agent. Never use supplier images, images with
text inside, or numbers no FACT supports.

## Diary of lessons (add one entry per round of feedback)
Format: date · what the owner said · the rule it became · what changed.

- 2026-11-15 · "ficou uma merda, amador" (page published as plain text) · the look has to be drawn
  with real styles, and a model must not write inline styles by hand · ADR-061: a closed list of
  styles, components drawn by code, tool `render_page`.
- 2026-11-15 · "horrível" (light soft cards, like an admin panel) · a store page needs an identity:
  dark opening, big numbers, a studio photo; photos without frames · dark opening block, number
  tiles, studio images, photos in a grid.
- 2026-11-15 · "muito bloco com texto, cada bloco único, não tem boa estética" (a stack of equal text
  cards) · a benefit that matters gets a photo and is told as a story; the small ones share ONE list
  with dividers; never a column of identical boxes · stories with photo, one list for the rest,
  numbered steps without a card.

- 2026-11-15 · (on the live store, my own check) the theme's CSS broke three things the preview did
  not show: it forces `white-space: nowrap` on table cells (text cut off), adds a 32 px margin above
  every table, and draws list bullets with `li::before` (a dot outside the li). · a preview outside
  the store theme proves nothing about the look: test in the store theme before it reaches customers,
  and write every block so the theme cannot break it (`white-space:normal` on cells, `margin:0` on
  the table, `overflow:hidden` and `list-style:none` on every `li`, short tile labels) · allowlist
  gets `white-space:normal`; components carry those rules.

## Before a page goes live
1. Build the page for a DRAFT copy of the product (or a draft product) and open it in the store theme
   at 400 px: check the table, the bullets, the tiles, the images and the horizontal scroll.
2. Only then replace the description of the live product, with the previous HTML saved to restore.

## Still to test (next rounds)
- A second product from another category, to see which blocks hold and which are specific to one product.
- Whether the accent color should follow each product.
- A reviews block when the store has real reviews; a comparison block; a short video.
- Side-by-side layout on wide screens (inline styles cannot respond to width; the theme CSS could).
