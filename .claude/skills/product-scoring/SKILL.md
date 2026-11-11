---
name: product-scoring
description: Score a product 0-100 on the Homefy product rubric (pain/desire, 3-second demo, retail scarcity, economics, supplier, UGC potential, Q4 fit, compliance risk), apply hard stops, and decide TEST, KIT_ONLY, ASK_OWNER, NEEDS_DATA or REJECT. Use after fact extraction and landed cost, for submissions and catalog re-scoring.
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
| Landed cost unknown | | not a hard stop: economics scores 0, and the decision is ASK_OWNER (owner submission) or NEEDS_DATA (discovery) |

Each red flag found goes into `compliance_flags` with severity red and the evidence
(the words on the page, as data). Fixable wording is amber. A red flag is decided here
and nowhere else: the score never lifts it.

## Rubric (100 points)
The `score` object uses exactly these eight keys, each with `points`, `max` and
`evidence`. The `max` values are fixed and add up to 100.

| Key | Criterion | Max | Full points when | Partial |
| --- | --- | --- | --- | --- |
| `pain_or_desire` | Pain or desire | 20 | Problem said in one sentence; customers already complain about it (the page, the owner's notes, the discovery dossier) | 10 if the desire is real but nice-to-have |
| `demo_3s` | 3-second demo | 15 | A silent video shows before and after or the effect | 7 if it needs explanation or voice |
| `retail_scarcity` | Hard to find in retail | 10 | Not in major US retailers with fast delivery | 5 if in retail but at a much higher price or different form, or when you have no market evidence yet |
| `economics` | Economics | 20 | Price ≥ 3× landed cost AND price ≥ $25 | 10 if price $15-25 with 3×; 0 under $15 (KIT_ONLY) or when the landed cost is unknown |
| `supplier_delivery` | Supplier and delivery | 10 | Max processing + transit known and fits the page promise; supplier history clean | 5 if known but slow (> 12 business days); 0 if unknown |
| `ugc_potential` | UGC creative potential | 10 | 3 distinct concepts fit without forcing (angle, persona, setting) | 5 if only 1-2 |
| `q4_fit` | Q4 seasonal fit | 5 | Works as a gift or for winter/holidays | 2 if neutral |
| `compliance_risk` | Compliance risk | 10 | No trademark, no health promise, nothing restricted | 5 amber (fixable wording); 0 red |

Notes on evidence you really have:
- You run before the Market Researcher: there is no EvidencePack. Market evidence is
  only the page, the owner's notes and, in discovery, the dossier (a long-running ad is
  a signal of demand, never proof of profit).
- "Known" delivery means the MEASURED range from `get_shipping_policy`. A time printed
  on the supplier page is a CLAIM: without a measured range `supplier_delivery` is 0.
- `q4_fit` rates the product (gift, winter, holidays), not whether it can still arrive
  for Christmas. When no delivery range is measured, add the open question that a
  Christmas promise cannot be made for it.
- The price is the owner's proposed price, or the price floor when there is none.

## Decision
Apply in this order; the first that matches wins.
1. Discovery candidate with a datum only the owner can give (`missing_data` with
   `owner_decision_required`) → NEEDS_DATA. Keep every red flag you found in
   `compliance_flags`: the code blocks a red candidate before it looks at the decision.
2. Landed cost unknown (owner submission) → ASK_OWNER, with the red flag
   `economics_unknown` and any compliance red you found.
3. Any compliance red flag → REJECT (a surveillance or therapeutic product that could
   be re-positioned: REJECT, with the open question for the owner).
4. Price floor under $15 → KIT_ONLY (any score).
5. Total ≥ 70 → TEST.
6. Total 55-69 → KIT_ONLY when the product works as an add-on to a hero product;
   otherwise ASK_OWNER, naming the judgment call (seasonality, supplier risk, amber
   compliance). Any children's or safety question is ASK_OWNER.
7. Total < 55 → REJECT.

## Steps
1. Run hard stops with evidence.
2. Score every criterion; one sentence of evidence each, citing the fact keys or the
   dossier signal behind it. If evidence is missing, give the lower partial and say why.
3. Duplicates: `catalog_search` by generic name and function; a near-duplicate
   lowers "hard to find" by 5 and is reported in `duplicates` (cannibalization). An
   empty result is "no duplicate found", said in the evidence.
4. Sum: `total` is exactly the sum of the eight `points`. Decide. Write the single
   biggest reason for the decision.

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
