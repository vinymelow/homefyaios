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

### 2026-11-30 · Image and video kit for LiftPro and MixerPro (Picsart; Wan 3.0 for video)
- **Check the catalogue properly before saying a product is missing.** A multi-term `title:A OR title:B` search
  returned nothing, even for a product that exists. Search each product on its own (`query: "Name"`) and read
  `templateSuffix`: all seven section pages (curlify, liftpro, mixerpro, musclefy, pedify, sleepfy, vacuum) are
  ACTIVE products with their template already set.
- **Anchor every image on the product's clean studio shot** (the 1080x1080 featured image, white background).
  Nine of ten stills kept shape, colour and handle faithfully with "keep the exact shape and colour".
- **A "problem" image must NOT use the product reference.** With the reference attached the model put the red
  movers on the floor of the "dragging by hand" scene. Generate problem scenes without the product image.
- **Wan 3.0 drifts on long clips.** A 5 s clip from a clean product frame kept the product for about two
  seconds, then zoomed in and replaced the blender by a plain tumbler (no ring handle). Use short clips (about
  3 s), say "static camera, no zoom, the product stays the same size and position", check the frame strip
  (`ffmpeg ... tile`) before upload, and trim to the faithful part. Keep the start frame a real or approved image.
- **Cost (Wan 3.0, no audio):** 4 s at 720p = 12 credits; 5 s at 1080p = 30. Stills = 2 credits each.
- **Job status reads are rate limited (HTTP 429).** Read one job at a time and not in a tight loop; a job read
  can fail with "provider's message not included" while the render is still running. Never resubmit a call
  that seemed stuck (it may have charged): read its handle later, and check the Drive for the saved file.
- Allowed aspect ratios for the still model: 1:1, 16:9, 9:16, 3:4, 4:3, 2:3, 21:9 (no 4:5).

### 2026-11-30 · Sleepfy: clips from images the page already had
- **Reuse the page's own approved stills as start frames; crop them first.** The Sleepfy images were 16:9; a square
  crop (`convert -crop 768x768+X+0`) around the product and a 3:4 crop for the hero kept the mask and the face in
  frame. Upload the crops as files (`sl-step-1.png`, `sl-hero-34.png`) and use them as poster and start frame.
- **One new still was enough.** Step 2 ("put the mask on") had no matching image, so one still (2 credits) was made
  with two references (the studio shot and the hero). Four 3 s clips at 720p (12 credits each) kept the product
  faithful in every frame strip; the whole kit cost 52 credits.
- **Upload files without the browser widget:** `stagedUploadsCreate` (resource IMAGE or FILE, `fileSize` for video),
  `curl` the form with every returned parameter and the file last, then `fileCreate` with the `resourceUrl`.
  Wait for `READY` before using the URL as a start frame; `file_url` returns blank for a file that is not ready.
- **Check which theme is live before committing.** The draft from the earlier round had been published by the
  owner; a commit to the live theme is only kept as a saved version ("awaiting publish") and nothing shows. Read
  the theme role (`themes(roles:[MAIN])`), and when the target is live, duplicate it into a new draft first.
- **Edit theme files by rebuilding with `head`/`sed -n`/`cat`:** the sandbox `sed` rejects `r`, and an `r` plus `d`
  pair silently keeps only the delete. Guard the rebuild with a `grep -q` on each line that is replaced.

## Before a page goes live
1. Build the page for a DRAFT copy of the product (or a draft product) and open it in the store theme
   at 400 px: check the table, the bullets, the tiles, the images and the horizontal scroll.
2. Only then replace the description of the live product, with the previous HTML saved to restore.

## Still to test (next rounds)
- A second product from another category, to see which blocks hold and which are specific to one product.
- Whether the accent color should follow each product.
- A reviews block when the store has real reviews; a comparison block; a short video.
- Side-by-side layout on wide screens (inline styles cannot respond to width; the theme CSS could).
