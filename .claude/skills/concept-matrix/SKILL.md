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
New concept = changes at least 2 of the 5 dimensions vs every other new concept in the
sprint AND vs every concept this product already made (get_concept_history.productConcepts
with made = true). Against other products' live concepts (accountConcepts): as far as you can.
Distance score = number of dimensions changed (0-5). Required ≥ 2; target ≥ 3 for at
least one concept per sprint.
The code measures distance on the text of each dimension (case, accents and punctuation
ignored). "busy parent" vs "busy mom" counts as a change to the code and as no change to
Meta: change the idea, not the wording. A dimension you keep is written exactly as the
history has it.

## Sprint composition
In the app the number of concepts is `creativeRound.roundConcepts`; the table decides the
mix inside that number, and is the whole rule only in manual mode.
| Situation | Sprint |
| --- | --- |
| New product (no made concept) | all new; at least 3 different angles or formats |
| Product with an owner-approved concept | new concepts + up to 2 iterations of it (iteration: new hook set, or change exactly 1 dimension) |
| Owner rejected a concept | read the reasons; do not return to that idea with other words |
| Fatigue named in the task input (CONCEPT_FATIGUE) | new concepts, none sharing the angle of the fatigued one |
| Fatigue named in the task input (AUDIENCE_FATIGUE) | new persona and setting |
| Account weekly range (manual mode) | `ads.new_concepts_per_week` in knowledge/ops/limits.yaml, across all products |
Reserve: at least 1 concept per sprint is a "bet": an angle the CopyDoc strategy did not
pick as primary (its backup angle, or a customer phrase in the copy). Say in its "tests"
line that it is the bet.

## Steps
1. Pull what exists (get_concept_history): each made concept's five dimensions, how its
   videos ended (approved, rejected, failed) and the owner's reasons. The tool has NO
   performance numbers (hook rate, CTR, CPA): none is cited, and "best" means
   owner-approved. First round: the tool says so; there is nothing to iterate on.
2. List candidate angles with evidence: the CopyDoc strategy (primary and backup angle,
   awareness, objections) and the facts. An angle with no fact behind its demo is dropped.
3. Draft about twice the concepts you need; compute distance pairwise and vs made concepts.
4. Keep the best set meeting the composition and distance rules; prefer concepts whose
   demo the real product media can show.
5. Give each concept an id from `freeConceptIds` (`c1`, `c2`...; an id is never reused
   for a product) and record `distinct_from` with the dimensions that really changed.

## Example (Fridge Storage Rack, new product, illustrative)
| Concept | Angle | Format | Persona | Setting | Proof |
| --- | --- | --- | --- | --- | --- |
| c1 | space saving | silent demo | home cook | kitchen fridge | measurement on screen |
| c2 | organization | old way vs new way | busy parent | family fridge | side-by-side |
| c3 (bet) | gift | UGC talking (real creator) | gift buyer | holiday kitchen | live demo |
Pairwise distance: c1-c2 = 4, c1-c3 = 5, c2-c3 = 5.

## Checklist
- [ ] Every new concept changes ≥ 2 dimensions vs all others and vs every made concept
- [ ] The change is a different idea, not a different wording
- [ ] Composition matches the product's situation and the number asked
- [ ] At least one bet, named in its "tests" line
- [ ] Concept ids from freeConceptIds; distinct_from lists only real differences
- [ ] No performance cited; "best" means owner-approved
- [ ] Demo uses real footage where possible
