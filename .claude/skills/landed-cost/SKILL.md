---
name: landed-cost
description: Compute a product's landed cost, contribution margin before ads, break-even CPA and ROAS, the 3x price floor and the KIT_ONLY flag for Homefy. Use after fact extraction for every product scored, and whenever price, unit cost or shipping changes.
---

# Landed cost and price floor

## Definitions (Homefy)
- **Unit cost**: what the supplier charges per unit for the variant sold.
- **Landed cost** = unit cost + shipping to the customer charged by the supplier +
  duties or import fees not already included + packaging/inserts if any.
  Since the US ended duty-free de minimis treatment for low-value imports in 2025,
  check whether the supplier's price is delivered duty paid (DDP). If unknown, add an
  open question and use the supplier's duty estimate, never zero.
- **Payment fees** = price × rate + fixed fee, using the rate in
  knowledge/frameworks/unit-economics.md (the store's real Shopify Payments plan).
- **Returns allowance** = price × return rate from unit-economics.md (default there,
  category-specific if known).
- **Contribution margin before ads (CM)** = price − landed cost − payment fees −
  returns allowance − shipping subsidy (if the store charges the customer less than
  it pays).
- **Break-even CPA** = CM (in dollars per first order).
- **Break-even ROAS** = price ÷ CM = 1 ÷ CM%.
- **Price floor** = 3 × landed cost (minimum price to test).
- **KIT_ONLY** = true when the realistic selling price is under $15 (a price floor
  under $15 always means kit_only true).
- The Product Analyst runs BEFORE the Market Researcher: there is no EvidencePack and no
  market price band yet. The only market price you may have is the competitor price in
  the discovery dossier.

## Steps
1. Get the unit cost from `get_submission` (`unitCostCents`) or the owner's notes. Do
   not guess it from the supplier page if it shows a range; use the variant actually
   sold. A competitor's selling price is never a unit cost.
2. Get the supplier shipping cost to the US (`shippingCostCents`, or the page) for the
   method whose transit time the page will promise (not the cheapest if it is slower
   than the promise).
3. Unit cost or shipping missing: `landed_cost_cents` and `price_floor_cents` are both
   null and `kit_only` is false. Then, by mode: owner submission → red flag
   `economics_unknown`, decision ASK_OWNER, the question in `open_questions`;
   discovery → no flag, decision NEEDS_DATA with `missing_data` (`unit_cost`,
   who `owner_decision_required`; `shipping_cost`, who `external_source`). Never
   estimate the missing number. Stop this skill here.
4. Compute landed cost in integer cents. Round up.
5. Compute price floor = 3 × landed cost, and round up to the store's price ending
   (.90 or .99 as used in the catalog): never more than 99 cents above 3 × landed cost.
6. Take the proposed price: the owner's (notes), or the price floor if none.
7. Only when the store rates in unit-economics.md are filled (not TODO): compute fees,
   returns allowance, CM, CM %, break-even CPA and ROAS at that price. With the rates
   still TODO, do not borrow a rate from memory: say "store rates not filled" in the
   economics evidence and add the open question for the owner.
8. Flags and notes:
   - price floor < $15 → `kit_only` true
   - duties not stated as included (DDP) → amber flag `duties_unknown`
   - discovery: the dossier's competitor price is below your price floor → say so in
     the economics evidence and in `open_questions` (the market sells under our minimum)
9. Bundle check for KIT_ONLY: compute the same numbers for a 2-pack and for a
   kit with a related product, and say which reaches $25+.

## Worked example (illustrative numbers, replace with real rates)
Fridge Storage Rack: unit $6.10, shipping $3.30, DDP → landed $9.40.
Price floor 3 × 9.40 = $28.20 → $28.90. Proposed price $29.90.
Fees at 2.9% + $0.30 = $1.17 (example rate). Returns 3% = $0.90.
CM = 29.90 − 9.40 − 1.17 − 0.90 = $18.43 (61.6%).
Break-even CPA $18.43; break-even ROAS 29.90 ÷ 18.43 = 1.62.

## Output (fields inside IntelBrief)
The IntelBrief has exactly three economics fields, in integer cents:
```json
{"landed_cost_cents": 940, "price_floor_cents": 2890, "kit_only": false}
```
Everything else you computed (proposed price, fees, CM, break-even CPA and ROAS, the
bundle options) goes, in one sentence with the numbers in cents, into the `evidence`
of the `economics` criterion. Any other field is refused by the contract.

## Checklist
- [ ] Unit cost and shipping from a source, not guessed; missing means null, by mode
- [ ] Duties handled (DDP or estimate) or the amber flag raised
- [ ] Fee rate taken from unit-economics.md, or "store rates not filled" said
- [ ] Price floor = 3 × landed cost, rounded up by at most 99 cents
- [ ] KIT_ONLY rule applied
- [ ] Only the three contract fields returned; the rest in the economics evidence
