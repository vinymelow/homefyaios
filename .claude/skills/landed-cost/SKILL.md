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
- **KIT_ONLY** = true when the realistic selling price is under $15, or when the
  price floor is above what the market band allows (EvidencePack price_band.high).

## Steps
1. Get unit cost from the submission or owner. If missing: stop and ask. Do not guess
   from the supplier page if it shows a range; use the variant actually sold.
2. Get supplier shipping cost to US for the method whose transit time the page will
   promise (not the cheapest if it is slower than the promise).
3. Compute landed cost in cents. Round up.
4. Compute price floor = 3 × landed cost, and round up to the store's price ending
   (.90 or .99 as used in the catalog).
5. Take the proposed price: the owner's, or the current Shopify price, or the price
   floor if none.
6. Compute fees, returns allowance, CM, CM%, break-even CPA and ROAS at that price.
7. Flags:
   - price < $15 → KIT_ONLY
   - CM% < 35% → amber "thin margin"
   - break-even CPA < $12 → amber "hard to buy a customer on Meta at this price"
   - unit cost or shipping missing → red "cannot score economics"
8. Bundle check for KIT_ONLY: compute the same numbers for a 2-pack and for a
   kit with a related product, and say which reaches $25+.

## Worked example (illustrative numbers, replace with real rates)
Fridge Storage Rack: unit $6.10, shipping $3.30, DDP → landed $9.40.
Price floor 3 × 9.40 = $28.20 → $28.90. Proposed price $29.90.
Fees at 2.9% + $0.30 = $1.17 (example rate). Returns 3% = $0.90.
CM = 29.90 − 9.40 − 1.17 − 0.90 = $18.43 (61.6%).
Break-even CPA $18.43; break-even ROAS 29.90 ÷ 18.43 = 1.62.

## Output (fields inside IntelBrief)
```json
{"landed_cost_cents": 940, "price_floor_cents": 2890, "proposed_price_cents": 2990,
 "fees_cents": 117, "returns_allowance_cents": 90, "cm_cents": 1843, "cm_pct": 61.6,
 "breakeven_cpa_cents": 1843, "breakeven_roas": 1.62, "kit_only": false,
 "economics_flags": [], "bundle_options": []}
```

## Checklist
- [ ] Unit cost and shipping from a source, not guessed
- [ ] Duties handled (DDP or estimate)
- [ ] Fee rate taken from unit-economics.md
- [ ] Price floor = 3 × landed cost
- [ ] KIT_ONLY rule applied
- [ ] Break-even CPA and ROAS computed at the proposed price
