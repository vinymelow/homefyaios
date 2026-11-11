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

## Who computes it
In the app the margin engine (E2) computes the envelope from the product's price and
cost and the owner's limits, and `get_margin_envelope` returns it. You COPY it: no
arithmetic on money, no rounding, no "improved" number (the validator compares the six
fields one by one and refuses a plan that differs). The formulas below are there so you
can explain the numbers and, in manual mode only, compute them by hand and show the
arithmetic. `get_margin_envelope` returning `ok: false` means a price, a cost or an
owner ceiling is missing: no plan, and you say which.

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
1. App: call get_margin_envelope. Manual mode: get all inputs; if price, landed cost
   or fee rate is missing, stop with "envelope missing: {field}".
2. App: copy the numbers. Manual mode: compute them and show the arithmetic.
3. A low target CPA makes acquisition on Meta hard at this price: write it in `risks`
   with the number (no fixed dollar line exists in limits.yaml; do not invent one) and
   note that a bundle is the owner's alternative.
4. One ad set gets `dailyPerConceptCents`. If all concepts at that amount pass the
   account cap, plan fewer ad sets, cutting the lowest-priority first (bets before
   iterations of approved concepts), and say which wait.
5. `peakExceedsBreakeven` true: the expected CPA at peak CPM passes break-even. Write
   it in `risks` and do not plan this test through the peak days.

## Example (illustrative)
Price $29.90, landed $9.40, fees $1.17, returns $0.90 → CM $18.43.
Break-even CPA $18.43; ROAS 1.62. Target CPA (ratio 0.7) $12.90.
Max test per concept = min($75 cap, 3 × 18.43 = $55.29) = $55.29 → over 5 days = $11/day.
Peak: expected CPA × 1.3; a concept at $14 CPA in October would run ~$18.20 at peak,
right at break-even → do not scale it in the freeze window without better CVR.

## Output (AdTestPlan.envelope)
Integers only: money in cents, ROAS and the CPM multiplier in thousandths. Exactly these
seven keys (the daily amount per concept is not a key of the envelope; it is the ceiling
of each `ad_sets[].daily_budget_cents`). With the illustrative numbers above:
```json
{"breakeven_cpa_cents": 1843, "breakeven_roas_milli": 1622, "target_cpa_cents": 1290,
 "max_test_budget_per_concept_cents": 5529, "daily_account_cap_cents": 50000,
 "cpm_multiplier_milli": 1000, "source": "E2 + limits"}
```

## Checklist
- [ ] App: the six numbers copied from get_margin_envelope, untouched; manual: arithmetic shown
- [ ] ROAS and multiplier in thousandths, money in cents, no decimals
- [ ] Each ad set ≤ dailyPerConceptCents; total daily ≤ account cap
- [ ] peakExceedsBreakeven and a low target CPA written in risks
- [ ] Missing envelope stops the plan
