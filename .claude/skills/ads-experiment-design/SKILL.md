---
name: ads-experiment-design
description: Design or read an ad experiment the Homefy way - one decision, one change, a declared metric and guardrails, a duration counted in conversion cycles, a decision rule fixed before any spend, and an honest strength label when the budget is too small for a clear answer. Use when a test plan needs success and kill criteria, when proposing experiments, or when reading the result of a finished test.
---

# Ad experiment design and readout

Source: claude-ads@ac21644 - `skills/ads-test/SKILL.md`, `skills/ads-math/SKILL.md`, `ads/references/benchmarks.md`.
Adapted by ADR-038. Read `claude-ads` first (labels, comparability gate).

## The design card (every field filled before any spend, or the test is not designed)
1. Decision it will inform ("keep or stop concept C02", "move ad X to the scaling campaign").
2. Hypothesis, falsifiable: cause, effect, direction ("a price-in-the-first-line hook lowers CPA").
3. Treatment and control; the unit that varies (ad, ad set, landing page); the population (broad US 18+ by default).
4. Primary metric and its source: purchases and revenue from Shopify, delivery and clicks from Meta. Guardrails:
   contribution after ads, CPA against break-even, tracking divergence within the limit.
5. The smallest effect worth acting on, in money.
6. Duration in conversion cycles, not in days: read the click-to-purchase lag from the data (share of purchases within
   1 day and within 7 days). Lag unknown: say so and use the owner's `ads.test_window_days` as a placeholder.
7. Stop rule and decision rule, written now. The owner's rules in limits.yaml are the stop rules (kill-fast, kill,
   success); name each one as `owner rule` with its number.
8. Exclusions: freeze Nov 20 to Dec 1 (no structural test), a concurrent change, an unhealthy tracking window.

## One change at a time
A concept test changes the concept (two or more of angle, format, persona, setting, proof). A hook test changes only the
hook. An audience, budget or landing-page test changes only that. Two changes at once cannot be separated. All ad sets in a
broad-audience account compete in the same auction, so equal starting budgets are the control, and any edit mid-test voids
the read. If the account offers Meta's own A/B test tool, it gives a cleaner split; confirm it is available, do not assume.

## How much can this budget tell you?
Label every test `decision_grade` or `directional`.
- Needed sample for a difference between two conversion rates, per arm, two-sided 5% and 80% power:
  `n = 15.7 x p x (1 - p) / d^2`, where `p` is the average of the two rates and `d` the difference to detect, both
  per click or per session. Show the inputs. Baseline rate unknown: return `needs_input` and name where to read it
  (Shopify sessions to purchases for that product, 14 days or more).
- Cost of that sample: `n x cost per click`. If it exceeds the concept's test budget (`max_test_budget_per_concept_cents`
  and `ads.test_window_days`), the purchase test is not affordable: label it `directional`, say so in one plain sentence,
  and either use cheaper proxy metrics (hook rate, CTR, add-to-cart per click), always labelled `proxy`, or accept the
  owner's economic stop rules without claiming a statistical winner.
- The owner's kill and success rules are an economic decision rule under uncertainty: they limit the loss. They are not a
  significance test. Never describe a result reached by them as "statistically significant".

## Small counts: is one arm really ahead?
With about equal spend (or clicks) in both arms and no real difference, each purchase is a fair coin flip between the
arms. The table gives the smallest lead that happens less than 1 time in 20 by chance (exact binomial, one-sided).
Total purchases in both arms must be at least 5; with 4 or fewer, no split is clear.

| Total purchases | Smallest clear lead |
| --- | --- |
| 5 | 5-0 |
| 6 | 6-0 |
| 7 | 7-0 |
| 8 | 7-1 |
| 9 | 8-1 |
| 10 | 9-1 |
| 11 | 9-2 |
| 12 | 10-2 |
| 13 | 10-3 |
| 14 | 11-3 |
| 15 | 12-3 |
| 16 | 12-4 |
| 18 | 13-5 |
| 20 | 15-5 |

Spend per arm clearly unequal, or a total above 20: say the table does not apply and mark the read `directional`.
A lead that is not in the table is `inconclusive`, however good the CPA looks.

## Reading a finished test
1. Assignment integrity: both arms ran the same days, got comparable spend, and nothing was edited, paused or
   re-budgeted mid-test. Otherwise the verdict is `invalid`.
2. Data completeness: lag-mature window, tracking inside the divergence limit during the whole window.
3. The numbers: purchases, spend and CPA per arm, with the comparability gate applied. Put the lead against the table.
4. Verdict: `win`, `loss`, `inconclusive` or `invalid`, in one sentence for the owner. No peeking: a favourable day
   never ends a test, only the owner's stop rules do. No generalising beyond the tested product and audience.
5. Next step: a scale step (owner rule, preconditions checked), a second test, or stop.
6. Lessons: only from a finished test. A `directional` read gives a lesson at `confidence: low`, scoped to the
   product; never a store-wide rule.

## Output
- A7 (`AdTestPlan`): `ad_sets[].success_criteria`, `kill_criteria` and `graduation_rule` as sentences with numbers and
  their origin ("owner rule: kill if spend reaches $27.65 with 0 purchases by day 3"); the strength label and the
  planned decision date in `assumptions`.
- A8 (`InsightReport`): `proposed_experiments[]` with `hypothesis`, `change`, `metric`, `min_sample` (the computed
  number with its inputs, or "directional only: <why>"), `duration_days` and `decision_rule`; `proposed_lessons[]` only
  as step 6 allows; what you could not read goes to `data_gaps`.

## Checklist
- [ ] All eight design-card fields filled before spend
- [ ] One decision surface; no concurrent change; outside the freeze
- [ ] Strength labelled decision_grade or directional, with the sample maths or the reason it was skipped
- [ ] Stop rules named as owner rules with their numbers; none called significance
- [ ] Readout checked assignment, completeness, comparability and the small-count table
- [ ] Verdict, next step and lesson scope stated; no peeking, no over-generalising
