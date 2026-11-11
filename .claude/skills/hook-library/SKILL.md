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
The CreativeBrief accepts five values of `type`. The last column says which one each
hook is; "3 different types" means 3 different values of that column.
| Hook | What it does | Template (write originals) | Best for | `type` |
| --- | --- | --- | --- | --- |
| Persona call-out | Names who it's for | "If you [situation]..." | Specific users: renters, parents, students | persona_callout |
| Gift frame | Names the recipient | "The gift for the one who [trait]" | Q4 | persona_callout |
| Problem in action | Shows the annoying moment | (visual of the struggle) + 3-word text | Problem-aware, demo products | visual_surprise |
| Visual surprise | Unexpected motion or result | (product doing its thing, no words, 1s) | Demonstrable "wow" products | visual_surprise |
| Demo first | The product already working on its target, with its real sound | (product in use, close, 0-3 words) | Physical products with a visible action | visual_surprise |
| Plain statement | Says what it does | "This turns X into Y." | Solution-aware | bold_statement |
| Old way vs new way | Contrast | "Stop doing [old]. Do this." | Solution-aware | bold_statement |
| Offer lead | Leads with a real offer | "[Real offer], [end date]" | Most-aware, retargeting, BFCM | bold_statement |
| Number/list | Promise of a list | "3 things under $40 that fix a cramped [space]" | Never first person with an AI presenter | bold_statement |
| Question | Opens a loop | "Why does [space] always end up like this?" | Problem-aware | question |
| Before/after reveal | Shows the change | (same angle, cut on action) | Organization; never beauty with an AI presenter | before_after |

## Rules
- 3 hooks per concept, ids h1 h2 h3, 3 different values of `type`.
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
type and category. A row that says "n/a" has no measurement: choose by fit with the
awareness level and the product, and say nothing about which type "performs". Only with
measured rows: prefer types above the category median and keep 1 hook of an untested
type per sprint to keep learning.

## Hook refresh (a fatigued concept; manual mode today)
Keep the body. Write 3 new hooks whose `type` values the fatigued ad did not use where
possible. In the app a refresh is an "iteration" concept with its own new concept id,
`parent_concept_id` set, and hooks h1 h2 h3 (a brief always has 3 hooks and 5 beats).

## Output
`hooks: [{"id": "h1", "type": "persona_callout", "visual": "", "line": "", "on_screen": ""}]`
`line` may be empty in a visual-only hook; `on_screen` up to 120 characters by contract,
7 words by this skill.

## Checklist
- [ ] 3 different values of `type`, from the five the contract accepts
- [ ] Product by 2s
- [ ] Motion in frame 1 in every hook
- [ ] ≤ 7 words on screen
- [ ] No personal-attribute call-outs, no AI first-person
- [ ] Offer lead only with active offer
