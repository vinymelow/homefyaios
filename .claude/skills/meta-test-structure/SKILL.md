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
| Hook-level | Inside an ad set, pause a hook whose hook rate is < 60% of the best hook after 2,000 impressions |
| Success | ≥ 3 purchases with CPA ≤ target CPA over ≥ 3 days |
| Graduation | Success + Shopify-confirmed purchases ≥ 3 + tracking divergence within limit → propose moving the winning ad (same post ID) to the scaling campaign |
| Scale step | Scaling budget increases ≤ 20% per 48 h while CPA ≤ target; never during freeze except within policy |

## Steps
1. List audited creatives (PASS only) grouped by concept.
2. Create ad sets per concept with envelope budgets; name everything.
3. Write success, kill and graduation criteria with numbers for this product.
4. Check the plan's total daily budget against the cap.
5. Everything is created PAUSED; activation is a separate proposal.

## Output
AdTestPlan.campaign_structure and ad_sets with criteria filled as sentences with
numbers, e.g. "Kill if spend ≥ $27.65 with 0 purchases by day 3".

## Checklist
- [ ] Testing and scaling separate
- [ ] One concept per ad set; its hooks as ads
- [ ] Broad audience; no sensitive targeting
- [ ] Criteria with numbers from the envelope
- [ ] Graduation by rule; post IDs kept
- [ ] All PAUSED; total ≤ cap
