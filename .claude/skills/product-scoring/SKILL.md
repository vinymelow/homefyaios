---
name: product-scoring
description: Score a product 0-100 on the Homefy product rubric (pain/desire, 3-second demo, retail scarcity, economics, supplier, UGC potential, Q4 fit, compliance risk), apply hard stops, and decide TEST, KIT_ONLY, ASK_OWNER or REJECT. Use after fact extraction and landed cost, for submissions and catalog re-scoring.
---

# Homefy product scoring

## Hard stops (check before scoring)
| Red flag | Examples | Result |
| --- | --- | --- |
| Surveillance or hidden camera | "spy", "hidden", "nanny cam" positioning | REJECT for ads (a visible security camera can be re-positioned only with owner decision) |
| Therapeutic claim is the product | product only sells as "pain relief", "cures insomnia" | REJECT (or ASK_OWNER if it can sell on comfort/appearance) |
| Third-party trademark on the product itself | logo or brand name molded/printed | REJECT |
| Restricted or prohibited category | weapons, adult, tobacco/vape, supplements, prescription items, recalled items | REJECT |
| Children's product with safety certification needs (toys for under 12, sleep products for infants) | | ASK_OWNER (needs CPC/testing) |
| Electrical plug-in item without US plug or 110-120 V | | REJECT until a US version exists |
| Landed cost unknown | | stop; ask for unit cost |

## Rubric (100 points)
| Criterion | Max | Full points when | Partial |
| --- | --- | --- | --- |
| Pain or desire | 20 | Problem said in one sentence; customers already complain about it (EvidencePack phrases, search terms) | 10 if the desire is real but nice-to-have |
| 3-second demo | 15 | A silent video shows before and after or the effect | 7 if it needs explanation or voice |
| Hard to find in retail | 10 | Not in major US retailers with fast delivery | 5 if in retail but at a much higher price or different form |
| Economics | 20 | Price ≥ 3× landed cost AND price ≥ $25 | 10 if price $15-25 with 3×; 0 under $15 (KIT_ONLY) |
| Supplier and delivery | 10 | Max processing + transit known and fits the page promise; supplier history clean | 5 if known but slow (> 12 business days); 0 if unknown |
| UGC creative potential | 10 | 3 distinct concepts fit without forcing (angle, persona, setting) | 5 if only 1-2 |
| Q4 seasonal fit | 5 | Works as a gift or for winter/holidays | 2 if neutral |
| Compliance risk | 10 | No trademark, no health promise, nothing restricted | 5 amber (fixable wording); 0 red |

## Decision
- TEST: total ≥ 70 and no red flag.
- KIT_ONLY: price under $15 (any score), or score 55-69 and the product works as an
  add-on to a hero product.
- ASK_OWNER: score 55-69 with a judgment call (seasonality, supplier risk, amber
  compliance), or any children's/safety question.
- REJECT: < 55, or any red flag.

## Steps
1. Run hard stops with evidence.
2. Score every criterion; one sentence of evidence each, citing fact ids or
   EvidencePack items. If evidence is missing, give the lower partial and say why.
3. Duplicates: search the catalog by generic name and function; a near-duplicate
   lowers "hard to find" by 5 and is reported (cannibalization).
4. Sum and decide. Write the single biggest reason for the decision.

## Calibration examples (Homefy catalog, illustrative)
- Fridge Storage Rack (~$30, landed ~$9): pain 18, demo 15, retail 6, economics 20,
  supplier 7, UGC 9, Q4 3, compliance 10 → 88 TEST.
- Magic Storage Rack ($6.27): economics 0 → KIT_ONLY regardless of score.
- HomeSpy Camera with "spy" tag: red flag → REJECT for ads; ASK_OWNER to re-position
  as a visible security camera.
- Sleepfy mask tagged "Insomnia": compliance amber (fixable: comfort/light-blocking
  language) → score continues with 5/10 on compliance.

## Checklist
- [ ] Hard stops checked first, each with evidence
- [ ] Points per criterion with one-sentence evidence
- [ ] Missing evidence scored low and noted
- [ ] Duplicates reported
- [ ] Decision follows the thresholds exactly
