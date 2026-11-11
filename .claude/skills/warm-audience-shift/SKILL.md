---
name: warm-audience-shift
description: During a real offer window (early access through Cyber Monday, or any active offer), propose moving 10-15% of prospecting budget to warm audiences - video viewers, engagers, site visitors, add-to-carts, email list - with offer-led creative and frequency limits. Use in ad plans whenever offers/active.yaml has an active offer for the products in the plan.
---

# Warm audience shift

## Why
During an offer window, people who already know the product are the cheapest
conversions, and the offer is the reason to come back. References for BFCM (Flighted,
Darkroom, Klaviyo) recommend building warm pools in October and spending more on them
during the offer days.

## Pools (build them in October so they have size by November)
| Pool | Definition | Min size to run |
| --- | --- | --- |
| Video viewers | ThruPlay or 50%+ viewers of Homefy ads, last 60 days | 1,000 |
| Engagers | Instagram/Facebook engagers, last 60 days | 1,000 |
| Site visitors | All visitors, last 30 days (Meta pixel/CAPI) | 1,000 |
| Product viewers | Viewed the hero product, last 14 days | 500 |
| Add-to-cart no purchase | last 14 days | 300 |
| Email/SMS list | Klaviyo list sync (consented customers/subscribers) | 1,000 |
Exclude purchasers of the same product in the last 30 days.

## Rules
- Shift 10-15% of prospecting budget during the offer window only; return it after.
- Warm creatives lead with the real offer and its end time (offer lead hook, static
  offer, BF/CM versions). Offer and dates exactly as active.yaml.
- Frequency guard: if warm-pool 7-day frequency > 4 and CTR is falling, reduce budget
  (warm audiences tire fast).
- If a pool is below minimum size, merge pools (visitors + engagers) rather than
  running tiny ad sets.
- In the freeze window, warm ad sets must already exist (created by Nov 19); during
  the freeze only budgets move.
- Never use sensitive-attribute audiences; customer list uploads only with consent
  per Klaviyo and the platform's terms.

## Output (AdTestPlan.warm_audience_plan)
ONE string of at most 1000 characters (the contract has no object here), or `null` when
no offer is active. The plan's `ad_sets` stay broad prospecting: the warm shift is a
recommendation the owner applies, not ad sets of this plan. Write, in this order:
window and offer id; shift percent (inside `season.warm_shift_pct` of limits.yaml) and
what it is a percent of; pools and their sizes, or "size unknown" (never an estimate
from memory); the offer-led creatives by name; the frequency guard with the owner's
number (`fatigue.warm_frequency_7d_max`); the return date. Example:
`"Window 2026-11-27 to 2026-11-30, offer OFF-BF-2026. Shift 12% of prospecting daily budget (owner rule 10-15%). Pools: site visitors 30d + engagers 60d, size unknown (bring Audiences screen). Creatives: the BF offer-lead versions. Guard: 7-day frequency above 4 with CTR falling, reduce. Return 2026-12-01."`

## Checklist
- [ ] Active offer exists for the window (get_active_offers), else null
- [ ] One string within 1000 characters; no pool size from memory
- [ ] Shift 10-15% of prospecting, with return date
- [ ] Pools sized; small pools merged
- [ ] Offer-led creatives with exact offer terms
- [ ] Frequency guard set; ad sets exist before the freeze
