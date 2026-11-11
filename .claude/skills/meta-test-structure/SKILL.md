---
name: meta-test-structure
description: Structure Homefy's Meta campaigns - a testing campaign separate from scaling, one ad set per concept with its 3 hooks as ads, broad US audience, purchase optimization, naming, success and kill criteria, and rule-based graduation to the scaling campaign. Use for every ad plan the Ads Strategist proposes.
---

# Meta test structure

## Principles (summarized from Atria, Darkroom, Sam Piliero, Balistro)
- Keep testing and scaling separate: new concepts in a testing campaign with modest
  budget; proven winners in a scaling campaign with more budget (CBO or Advantage+).
- One concept per ad set so results do not mix. The hooks of that concept are the
  ads inside it.
- Broad targeting; the creative does the targeting.
- Winners graduate by rule, not by opinion.

## Structure
```
HF_TEST_{YYYYMM}            (Sales objective, ABO, status PAUSED at creation)
  └─ {product}_{concept}     (ad set: broad US 18+, Advantage+ audience if used, purchase optimization, daily budget per envelope)
       ├─ {product}_{concept}_h1_v1
       ├─ {product}_{concept}_h2_v1
       └─ {product}_{concept}_h3_v1
HF_SCALE_{YYYYMM}           (Sales objective, CBO or Advantage+ sales campaign)
  └─ winners (post IDs reused to keep social proof)
```
- Placements: Advantage+ placements unless a creative only exists in 9:16 (then
  Reels/Stories placements plus 4:5 crop if available).
- Exclusions: recent purchasers (last 30 days) from prospecting if the platform setup
  allows; never exclude or target by sensitive attributes.
- KIT_ONLY products: never their own ad set; appear only as bundle in a hero's ads.

## Criteria (defaults; real numbers from knowledge/ops/limits.yaml)
| Rule | Default |
| --- | --- |
| Minimum read | No decision before spend ≥ 1 × break-even CPA or 3 days, whichever comes later (except kill-fast) |
| Kill-fast | Spend ≥ 1.5 × break-even CPA with 0 purchases and add-to-cart rate below the account median → pause ad set |
| Kill | After ≥ 3 purchases, CPA > 1.3 × break-even CPA for 3 consecutive days → pause |
| Hook-level | Inside an ad set, compare hooks only after `fatigue.min_impressions_window` impressions each; a hook far behind the best is a pause proposal for the owner (no owner threshold exists yet for "far behind": say so, do not invent one) |
| Success | ≥ 3 purchases with CPA ≤ target CPA over ≥ 3 days |
| Graduation | Success + Shopify-confirmed purchases ≥ 3 + tracking divergence within limit → propose moving the winning ad (same post ID) to the scaling campaign |
| Scale step | Scaling budget increases ≤ 20% per 48 h while CPA ≤ target; never during freeze except within policy |

## Steps
1. List audited creatives (list_audited_creatives) grouped by `conceptId`. None: no plan.
2. One ad set per concept (at most 5 in a plan), its hooks as ads (at most 6), each at
   the envelope's `dailyPerConceptCents`; name everything, every name unique.
3. Write success, kill and graduation criteria with numbers for this product: the
   owner's multiples from limits.yaml applied to the envelope's break-even and target
   CPA, each labelled "owner rule". These sentences document the test; the rules engine
   decides pauses and scale from the owner's limits, not from your text.
4. Check the plan's total daily budget against the cap; over the cap, plan fewer ad sets.
5. Everything is created PAUSED; activation is a separate action with its own card.

## Output (AdTestPlan, no new fields)
- `campaign_structure.testing` and `.scaling`: both with `objective: "OUTCOME_SALES"`
  and `status: "PAUSED"`; testing is `ABO`, scaling `CBO` or `ADVANTAGE_PLUS`. The
  scaling campaign is created empty and paused; nothing graduates by this plan.
- `ad_sets[]`: `audience` is always `"broad_us_18plus"` and `optimization` always
  `"PURCHASE"` (the contract accepts nothing else: exclusions and placements are notes
  for the owner in `assumptions`, not fields). `creative_ref` is the creative id.
- Criteria as sentences with numbers and origin, e.g. "Owner rule (limits.yaml
  kill_fast_spend_x_breakeven 1.5): kill if spend reaches $27.65 with 0 purchases".

## Checklist
- [ ] Testing and scaling separate
- [ ] One concept per ad set; its hooks as ads
- [ ] Broad audience; no sensitive targeting
- [ ] Criteria with numbers from the envelope and the owner's multiples, origin labelled
- [ ] Graduation by rule; post IDs kept
- [ ] audience and optimization are the two fixed values; both campaigns OUTCOME_SALES
- [ ] All PAUSED; each ad set ≤ dailyPerConceptCents; total ≤ cap
