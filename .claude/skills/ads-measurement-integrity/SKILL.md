---
name: ads-measurement-integrity
description: Decide whether Meta's numbers can be trusted for a money decision by reconciling Shopify orders with Meta-attributed purchases under the comparability gate, tracing one purchase from click to order, and checking pixel, server events, deduplication, attribution window, UTM coverage and consent. Use before scaling or killing on Meta numbers, when Shopify and Meta disagree, and whenever someone asks whether ROAS can be trusted.
---

# Measurement integrity

Source: claude-ads@ac21644 - `ads/references/conversion-tracking.md`, `skills/ads-attribution/SKILL.md`,
`skills/ads-server-side-tracking/SKILL.md`, `agents/audit-tracking.md`. Adapted by ADR-038. Read `claude-ads` first
(labels, comparability gate).

## The question this answers
"Can the owner move money on what Meta reports?" The answer is one of `trusted`, `trusted_with_limits`, `not_trusted`
or `unknown`, with the evidence. A tag or an API connection existing is not proof of accurate measurement.

## Steps
1. State the decision it supports (scale a concept, kill an ad set, the weekly retro) and fix the window: lag-mature, one
   timezone, USD. Meta's account day and the store day (`America/Denver`) can differ: write both down.
2. Inventory the sources and their definitions: Shopify orders (the truth), Shopify sessions and checkouts, the Meta pixel
   (browser), Meta server events if any, Meta-attributed purchases (with the account's attribution setting), Klaviyo
   revenue. Each one gets: event, value definition, window, click and view scope, counting method, dedup identity.
3. Comparability gate. Compare Shopify orders that came from Meta (identified by UTM or the session source Shopify keeps)
   with Meta-attributed purchases for the same campaigns, days and window. Never compare Shopify's total orders with Meta
   purchases (organic, email and direct are in the total), and never add Meta and Klaviyo revenue. UTM missing on the ads:
   the pair cannot be built, the result is `unknown`, and the fix is to add UTMs (a draft for the owner).
4. Divergence: `divergence_pct = 100 x |shopify_from_meta - meta_purchases| / shopify_from_meta`, whole days only, counts
   and sources shown. Compare it with `ads.tracking_divergence_max_pct` (owner_policy). If the policy engine already
   supplies the fact `data.tracking_divergence_pct`, that value wins and you only explain it. Few orders (a handful a
   day) make the percentage swing: show the counts and say the percentage alone proves little.
5. Trace one real purchase, as far as the tools and the owner's screens allow: click (ad, UTM) to session to order in
   Shopify to the Purchase event Meta received, with its value and currency. Name the break, if any. Do not read or store
   personal data; use order numbers and event ids.
6. Check the foundations (controls M01 to M10, M35, M39 in the controls file): Purchase event received and fresh, value and
   currency right, browser and server copies deduplicated, attribution setting recorded and the same across the ad sets
   being compared, consent state of the events. Hashing is not consent; do not recommend sending more personal data.
7. Only intended business outcomes may drive optimisation: confirm the optimisation event is Purchase and not an
   earlier funnel event. Refunds and cancellations: say whether Meta values are gross or net, and compare like with like.
8. Conclude. `not_trusted` needs observed impact (no Purchase event, confirmed double counting, wrong value or currency,
   optimising on a non-business event, personal data sent without a basis). A missing server-side connection alone is an
   opportunity. Anything that cannot be read is `unknown`, and the plan stays provisional.

## Consequences for the other agents
- `not_trusted` or `unknown` with an over-limit divergence: A7 proposes no scale step (the existing rule) and the next
  action is a tracking fix, owner-applied. The weekly retro labels every Meta figure "not reconciled".
- The result is a diagnosis, never a mutation. Fixes are drafts for the owner.

## Output (InsightReport, no new fields)
- `funnel_findings[]`: one row with `stage: "purchase"` (the contract has five funnel stages and no "measurement"
  stage; the purchase event is where measurement is judged), `metric: "divergence_pct"` (or the broken link), `value`,
  `baseline` (the limit), `diagnosis`, `confidence`, `action`. Only when you could compute it: the weekly retro in the
  app has no Meta or UTM data, so there the verdict is `unknown`, said in `data_gaps`, with no row.
- `headline`: the verdict word and one reason, in one line.
- `data_gaps[]`: each screen or export the owner must bring, named exactly.
- `proposed_experiments[]` only when a fix needs a test (for example UTM or event-id changes).
- With the audit skill active, also fill the measurement `control_findings`.

## Checklist
- [ ] Window lag-mature; both timezones and the currency written down
- [ ] Comparability gate applied; no total orders against Meta purchases, no summed revenues
- [ ] Divergence shown with counts and sources; policy-engine fact preferred when present
- [ ] One purchase traced, or the reason it could not be
- [ ] Verdict is one of trusted, trusted_with_limits, not_trusted, unknown, with evidence
- [ ] Missing evidence listed in data_gaps; fixes are drafts for the owner
