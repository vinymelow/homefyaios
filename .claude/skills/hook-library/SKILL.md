---
name: hook-library
description: Pick and write 3 hooks of different types for a Homefy ad concept from the hook taxonomy, using measured hook rates from knowledge/frameworks/hook-library.md and the product's customer language. Use for every concept in a sprint and every hook-refresh request from the fatigue engine.
---

# Hook library

## Why
The first 3 seconds decide whether anyone sees the rest. Meta tests hooks hard; 3 to
5 hooks on the same body is standard practice (Dara Denney via UGC Ads, Segwise).
When hook rate falls but hold rate holds, only the hook needs replacing.

## Taxonomy
| Type | What it does | Template (write originals) | Best for |
| --- | --- | --- | --- |
| Persona call-out | Names who it's for | "If you [situation]..." | Specific users: renters, parents, students |
| Problem in action | Shows the annoying moment | (visual of the struggle) + 3-word text | Problem-aware, demo products |
| Visual surprise | Unexpected motion or result | (product doing its thing, no words, 1s) | Demonstrable "wow" products |
| Demo first | The product already working on its target, with its real sound | (product in use, close, 0-3 words) | Physical products with a visible action |
| Plain statement | Says what it does | "This turns X into Y." | Solution-aware |
| Question | Opens a loop | "Why does [space] always end up like this?" | Problem-aware |
| Before/after reveal | Shows the change | (same angle, cut on action) | Organization, beauty appearance |
| Old way vs new way | Contrast | "Stop doing [old]. Do this." | Solution-aware |
| Gift frame | Names the recipient | "The gift for the one who [trait]" | Q4 |
| Offer lead | Leads with a real offer | "[Real offer], [end date]" | Most-aware, retargeting, BFCM |
| Number/list | Promise of a list | "3 things under $40 that fixed my [space]" | Avoid first-person if AI presenter |

## Rules
- 3 hooks per concept, 3 different types.
- Product or its effect on screen by 2s in every hook.
- Every hook is an action: frame 1 already moves. A presenter holding the product still
  and talking is not a hook (knowledge/frameworks/ugc-video-production.md section 3,
  which also maps each type to the CreativeBrief `type` enum).
- On-screen hook text ≤ 7 words, readable muted.
- Use customer phrases (EvidencePack) for wording when they fit; never quote a review
  as a testimonial.
- Offer lead only with an active offer and its allowed phrase.
- No personal-attribute call-outs ("Are you overweight?", "Struggling with anxiety?").
- No first-person claims in AI presenter mode ("3 things that fixed MY kitchen" →
  "3 things that fix a cramped kitchen").

## Using performance data
Read knowledge/frameworks/hook-library.md: hook rate (3-second views ÷ impressions) by
type and category. Prefer types above the category median; keep 1 hook of an untested
type per sprint to keep learning.

## Hook refresh (from fatigue engine)
Keep the body. Write 3 new hooks of types not used in the fatigued ad. Same concept id;
new hook ids (h4, h5, h6) and names `{product}_{concept}_{hook}_v{n}`.

## Output
`hooks: [{"id": "h1", "type": "persona call-out", "visual": "", "line": "", "on_screen": ""}]`

## Checklist
- [ ] 3 types, all different
- [ ] Product by 2s
- [ ] Motion in frame 1 in every hook
- [ ] ≤ 7 words on screen
- [ ] No personal-attribute call-outs, no AI first-person
- [ ] Offer lead only with active offer
