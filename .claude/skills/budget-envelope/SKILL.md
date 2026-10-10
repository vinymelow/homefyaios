---
name: budget-envelope
description: Compute or verify the Homefy ad budget envelope for a product - contribution margin, break-even CPA and ROAS, target CPA, max test budget per concept, daily account cap and seasonal CPM multiplier - from unit economics and knowledge/ops/limits.yaml. Use before any ad plan, scale proposal or budget change.
---

# Budget envelope

## Principles (Common Thread Collective, summarized)
Contribution margin, not platform ROAS, decides whether ads make money.
Break-even ROAS = 1 ÷ contribution margin % before ads. First-order profitability sets
the maximum you can pay to acquire a customer, unless the owner deliberately invests in
repeat purchase (not Homefy's default in Q4).

## Inputs
Product price, landed cost, fees and returns allowance (landed-cost skill or E2),
knowledge/ops/limits.yaml (caps, multipliers, test window), calendar phase.

## Formulas
- CM (per order) = price − landed cost − payment fees − returns allowance.
- AOV-adjusted CM: if the product's orders average more than 1 unit or include
  add-ons, use the real average order contribution from Shopify (last 30 days).
- Break-even CPA = CM. Break-even ROAS = AOV ÷ CM.
- Target CPA = break-even CPA × target_cpa_ratio (limits.yaml; default 0.7, i.e.
  leave 30% of CM as profit).
- Max test budget per concept = min(limits.max_test_budget_per_concept,
  3 × break-even CPA) over the test window (default 5 days).
- Daily budget per concept = max test budget ÷ test window days, rounded to whole dollars,
  never below limits.min_daily_budget_per_adset.
- Seasonal CPM multiplier: limits.season.cpm_multiplier (1.3 from Nov 20 to Dec 1).
  In peak, expected CPA = normal CPA × multiplier unless conversion rate rises; plan
  budgets so expected CPA ≤ break-even even with the multiplier.
- Account daily cap = limits.daily_account_cap; total of all proposed daily budgets
  must stay ≤ cap.

## Steps
1. Get all inputs; if price, landed cost or fee rate is missing, stop with
   "envelope missing: {field}".
2. Compute the numbers; show the arithmetic.
3. If target CPA < $10, flag "hard to acquire on Meta at this price; prefer bundle or
   KIT_ONLY" and recommend a bundle from offer-builder.
4. Sum proposed daily budgets across the plan; if above the cap, cut lowest-priority
   ad sets first (bets before iterations of winners) and say which.

## Example (illustrative)
Price $29.90, landed $9.40, fees $1.17, returns $0.90 → CM $18.43.
Break-even CPA $18.43; ROAS 1.62. Target CPA (ratio 0.7) $12.90.
Max test per concept = min($75 cap, 3 × 18.43 = $55.29) = $55.29 → over 5 days = $11/day.
Peak: expected CPA × 1.3; a concept at $14 CPA in October would run ~$18.20 at peak,
right at break-even → do not scale it in the freeze window without better CVR.

## Output (AdTestPlan.envelope)
```json
{"breakeven_cpa_cents": 1843, "breakeven_roas": 1.62, "target_cpa_cents": 1290,
 "max_test_budget_per_concept_cents": 5529, "daily_per_concept_cents": 1100,
 "daily_account_cap_cents": 50000, "cpm_multiplier": 1.0, "source": "landed-cost + limits.yaml 2026-10-08"}
```

## Checklist
- [ ] CM from real inputs; arithmetic shown
- [ ] Break-even and target CPA computed
- [ ] Per-concept budget ≤ min(cap, 3 × break-even CPA)
- [ ] Peak multiplier applied when in season
- [ ] Total daily ≤ account cap
