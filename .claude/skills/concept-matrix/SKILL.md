---
name: concept-matrix
description: Choose a sprint of genuinely distinct Meta ad concepts for a Homefy product across five dimensions (angle, format, persona, setting, proof), check distance against each other and every live concept, and balance new bets with iterations of winners. Use at the start of every creative sprint.
---

# Concept matrix

## Why (summarized from Darkroom, Atria, Balistro, Sam Piliero, 1-800-D2C)
Since Andromeda, Meta reads the creative itself (visuals, tone, pacing, message) to
decide who sees an ad. Near-identical variations are grouped and treated almost as one
ad. Winners come from feeding the system genuinely different concepts. For a small
brand: 2-4 new concepts a week in a testing campaign separate from scaling, iterate
inside what works, keep a share for new bets.

## Dimensions and Homefy options
| Dimension | Options |
| --- | --- |
| Angle | problem/solution, transformation, convenience, aesthetics, gift, organization, comfort, space saving, time saving |
| Format | UGC talking, silent demo, honest before/after, unboxing, listicle ("3 things..."), old way vs new way, static with offer, carousel |
| Persona | who uses (busy parent, student in a dorm, renter in a small apartment, person living alone, home cook, pet owner) or who gives (gift buyer) |
| Setting | kitchen, closet, bathroom, bedroom, car, entryway, living room decorated for the holidays, dorm |
| Proof | live demo, measurement on screen, side-by-side result, real review count, stress test (weight, water) |

## Distance rule
Same concept = differs only in hook, caption, music or color grade.
New concept = changes at least 2 of the 5 dimensions vs every other concept in the
sprint AND vs every concept live in the account for this product.
Distance score = number of dimensions changed (0-5). Required ≥ 2; target ≥ 3 for at
least one concept per sprint.

## Sprint composition
| Situation | Sprint |
| --- | --- |
| New product | 3 new concepts, at least 3 different angles or formats |
| Product in test with a winner | 2 new concepts + 2 iterations of the best (iteration: new hook set, or change exactly 1 dimension) |
| Product with fatigue (A8 says CONCEPT_FATIGUE) | 2-3 new concepts, none sharing angle with the fatigued one |
| AUDIENCE_FATIGUE | new persona and setting |
| Account weekly cap | 2-4 new concepts per week across all products |
Reserve: at least 1 concept per sprint is a "bet" — an angle gap from the EvidencePack.

## Steps
1. Pull live and past concepts (get_concept_history): dimensions and results (hook
   rate, hold rate, CTR, CPA vs break-even).
2. List candidate angles with evidence (A3 strategy, EvidencePack angle gaps and
   customer phrases, lessons).
3. Draft 6 candidates; compute distance pairwise and vs live concepts.
4. Keep the best set meeting the composition and distance rules; prefer concepts that
   use real product footage for the demo.
5. Give each concept an id: `{productshort}-C{nn}` (FSR-C04) and record
   `distinct_from` with dimensions changed.

## Example (Fridge Storage Rack, new product)
| Concept | Angle | Format | Persona | Setting | Proof |
| --- | --- | --- | --- | --- | --- |
| FSR-C01 | space saving | silent demo | home cook | kitchen fridge | measurement on screen |
| FSR-C02 | organization | old way vs new way | busy parent | family fridge | side-by-side |
| FSR-C03 (bet) | gift | UGC talking (real creator) | gift buyer | holiday kitchen | live demo |
Pairwise distance: C01-C02 = 4, C01-C03 = 5, C02-C03 = 5.

## Checklist
- [ ] Every concept changes ≥ 2 dimensions vs all others and vs live
- [ ] Composition matches the product's situation
- [ ] At least one bet from an angle gap
- [ ] Concept ids and distinct_from recorded
- [ ] Demo uses real footage where possible
