---
name: post-bfcm-review
description: Run Homefy's post-BFCM review between Dec 1 and Dec 10, 2026 - BFCM contribution vs plan, offer and creative performance (BF vs CM), new-customer cohort, email/SMS contribution, delivery and cutoff issues, refunds and delays, and lessons and January priorities. Use once after Cyber Monday and when the owner asks how BFCM went.
---

# Post-BFCM review

## Window
BFCM period = from the start of early access (per calendar) to Dec 1, with focus days
Nov 27 (BF) to Nov 30 (CM). Compare with: the season plan, the 4 weeks before
(non-promo baseline), and BFCM 2025 if the store has data.

## Questions to answer
1. **Money**: revenue, orders, AOV, CM, CM %, MER vs plan and baseline. Did discounts
   pay? Contribution per order on offer vs off offer.
2. **Offers**: each offer_id — orders, AOV, CM per order, discount cost; BOGO/bundles
   vs % off.
3. **Creative**: BF versions vs evergreen winners; CM-specific creatives vs BF; peak
   CPM actual vs the multiplier assumed; which concepts held through the freeze.
4. **Channels**: Meta vs email vs SMS vs organic; revenue per recipient for each
   campaign (Klaviyo) vs the store's normal.
5. **Customers**: new vs returning share; first-order products of new customers
   (these become January retention segments); repeat purchase in 30 days (later).
6. **Operations**: orders shipped late vs promise; delay notices sent; refunds and
   reasons; Christmas cutoff incidents; out-of-stocks.
7. **Compliance**: any Auditor blocks during BFCM; any customer complaints about
   offers or delivery.

## Steps
1. Pull data (Shopify orders and analytics, Meta insights, Klaviyo campaign/flow
   performance, the ledger).
2. Fill each section with numbers vs plan and baseline.
3. Write 5-8 lessons (scope, confidence, evidence) — only where evidence is solid.
4. Propose January: retention plan for new customers (A9), products to keep scaling,
   products to drop, knowledge changes (offers, thresholds, calendar for 2027).

## Rules
- Shopify is the source of truth for revenue and orders.
- Separate what the offer did from what the season did (baseline comparison).
- Late shipments are reported with counts and whether notices went out (FTC rule).

## Data you need
This review needs orders by offer, ad insights, Klaviyo results and the delivery record.
The app gives A8 none of them yet (only the weekly margin): run it in manual mode with
the read connectors, and for each question whose data is missing write the gap in
`data_gaps` and answer nothing. Offers that were never active in offers/active.yaml
did not exist: say so.

## Output
InsightReport with `period` = the BFCM window and no field beyond the contract: lessons
in `proposed_lessons` (scope, confidence, evidence), testable January items in
`proposed_experiments`, the three most important points in `owner_note`. January
priorities and knowledge-file proposals (calendar-2027 notes, offers learnings) go as
plain text after the JSON, in manual mode only.

## Checklist
- [ ] Contribution vs plan and non-promo baseline
- [ ] Every offer evaluated by CM per order
- [ ] BF vs CM creative compared; peak CPM vs assumption
- [ ] New-customer cohort captured for January
- [ ] Delivery issues and delay notices reported
- [ ] Lessons with evidence and confidence; no field outside the contract
- [ ] Every question without data is a named gap, not an estimate
