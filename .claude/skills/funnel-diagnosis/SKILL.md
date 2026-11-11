---
name: funnel-diagnosis
description: Diagnose where a Homefy product's funnel breaks - ad click-through, landing page view, add-to-cart, checkout, purchase - against its own baseline, name the most likely cause (message mismatch, price or shipping surprise, checkout friction, tracking) and propose the fix and an experiment. Use for "why is X not selling" questions and conversion drops.
---

# Funnel diagnosis

## Start from money
1. Contribution for the product in the period (revenue − COGS − shipping − fees −
   ad spend). Is it positive? vs baseline?
2. Then go stage by stage. Revenue from Shopify; platform numbers labeled.

## Stages and metrics
| Stage | `stage` in the report | Metric | Source |
| --- | --- | --- | --- |
| Ad | ad_click | CTR (link), CPC, CPM, hook rate, hold rate | Meta insights |
| Arrival | landing_view | landing page views ÷ link clicks (LPV rate) | Meta (pixel) |
| Engagement | add_to_cart | add-to-cart rate = ATC ÷ sessions on product | Shopify analytics / pixel |
| Checkout | checkout | checkout initiated ÷ ATC | Shopify |
| Purchase | purchase | purchases ÷ checkouts | Shopify |
| Overall | purchase | conversion rate = orders ÷ sessions | Shopify |

## Diagnosis table
| Symptom (vs own baseline) | Likely cause | Check | Fix to propose |
| --- | --- | --- | --- |
| CTR fine, LPV rate < 70% | Slow page, broken link, app bloat | Page speed, link, redirects | Fix link; lighten page media |
| Clicks fine, ATC low | Page does not deliver the ad's promise (message mismatch), weak proof in scale, price shock vs ad | Compare ad headline vs page headline; in-scale media present? price visible in ad? | Align headline; add in-scale proof (A4); test price-in-ad |
| ATC fine, checkout low | Shipping cost or delivery time revealed late; no trust signals in cart | Shipping settings; delivery line on PDP; cart | Show shipping/delivery on PDP; free-shipping threshold test |
| Checkout fine, purchase low | Payment friction, surprise taxes/fees, failed payments, missing wallets | Checkout settings; abandoned checkout reasons | Enable wallets; fix fees; abandoned checkout flow (A9) |
| All stages down at once | Traffic quality change (new audience/creative), tracking break, site issue | Shopify vs Meta divergence; site status | Tracking check; revert recent change |
| Shopify orders fine, Meta purchases down | Attribution/tracking issue, not demand | Divergence vs limit | No ad decisions until fixed |

## Rules
- No per-product funnel data (the weekly retro in the app has only the store's margin):
  write no funnel finding; name the gap in `data_gaps`. The diagnosis table is a list of
  hypotheses to test, never a finding by itself.
- Compare with the product's own last comparable period; exclude seasonal days
  (Halloween week, BFCM) from baselines.
- Minimum sample: ≥ 300 product sessions or ≥ 100 link clicks for stage rates; below
  that, "not enough data" and the sample needed.
- One primary cause, ranked alternatives, and what was ruled out.
- Every fix is a proposal to an owner agent (A3 copy, A4 page, A6 creative, A9 flows)
  or the owner (settings).

## Output
InsightReport.funnel_findings rows (`baseline` null when the product has no baseline of
its own; `confidence` low, medium or high) plus one experiment, e.g.:
`{"hypothesis": "Headline mismatch causes low ATC", "change": "PDP headline = ad promise 'Turn one shelf into two'", "metric": "ATC rate", "min_sample": "600 sessions per arm", "duration_days": 7, "decision_rule": "keep if ATC rate +15% relative"}`

## Checklist
- [ ] Margin first
- [ ] Each stage vs own baseline with sample size; `stage` is one of the five contract values
- [ ] No funnel data: no finding, gap named
- [ ] One primary cause with evidence; alternatives ruled out
- [ ] Fix routed to the right agent
- [ ] Experiment with decision rule
