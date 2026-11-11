---
name: weekly-retro
description: Write Homefy's Sunday weekly retro for Alfred's Monday briefing - contribution margin and MER vs last week and plan, winners and losers by product and concept, funnel and fatigue findings, experiments closed with results, lessons proposed, next week's priorities with the Q4 calendar. Use every Sunday (store time, America/Denver).
---

# Weekly retro

## Period
Monday 00:00 to Sunday 23:59, America/Denver (store day). Compare with the previous
week and, from Nov 1, with the season plan.

## What you have decides what you write
In the app the retro has two tools: the week's margin (query_metrics) and "right the
first time" (query_first_right). Sections 1, 2, 8 and 9 are written from them; sections
3 to 7 need product, creative, experiment and customer data that no tool gives yet, so
their arrays stay empty and each missing piece is one line in `data_gaps`. In manual
mode, with the read connectors, all nine sections apply.

## Sections (in this order)
1. **Headline** — one sentence: contribution margin this week vs last week (and vs
   plan only if a plan number is in your data; there is none in the app).
2. **Money** — revenue (Shopify), orders, COGS, shipping, fees, ad spend, CM, CM %, MER
   (revenue ÷ total ad spend), each vs last week. In the app these are `margin_view`
   and `baseline.margin_view`, copied; say which line moved the contribution. Do not
   derive AOV, break-even MER or any other figure yourself. `open_ad_days` above 0: the
   ad spend is incomplete, so say the margin is overstated. `baseline` null: no comparison.
3. **Products** — top 3 and bottom 3 by contribution (not revenue); for each, one line
   why (funnel-diagnosis).
4. **Creative** — concepts launched, concepts that reached CPA ≤ target, fatigue
   states (fatigue-diagnosis), hook types that won (update proposal for
   knowledge/frameworks/hook-library.md with measured hook rates).
5. **Experiments** — closed (result vs decision rule), running (days left), proposed.
6. **Lessons** — only from closed experiments with a result; scope and confidence.
7. **Customers** — top questions/complaints/return reasons (if data), FAQ or page
   proposals.
8. **Next week** — 3 priorities max, tied to the calendar file (the next milestone and
   its date), as experiments (at most 3) and as the third `owner_note` line. Agents above
   the "Ajustar" target (query_first_right) are named there too.
9. **Data gaps** — tools that failed, metrics missing, tracking divergence not measured.
   Never empty in the app.

## Rules
- Contribution margin first; ROAS only with margin context.
- Sample sizes for every rate; "not enough data" when below thresholds.
- No lesson from a single day or ad.
- Halloween week and BFCM week are compared with plan, not treated as baselines.
- Before section 2, run ads-measurement-integrity on the week's Meta numbers when you
  have them. If the verdict is not_trusted or unknown (always unknown in the app: say
  so once in `data_gaps`), label every Meta figure "not reconciled" (with its
  attribution window), and keep conclusions that rest only on Meta out of the lessons.
- Keep the Portuguese summary for Alfred to 3 lines: what happened, why, what next.

## Output
InsightReport with `period` = the week of query_metrics (copied). The 3-line summary is
`owner_note`; there is no other summary field and no field for knowledge-file changes.
In manual mode only, proposals to update knowledge files (hook-library rates, fatigue
thresholds) go as plain text after the JSON, for the owner to decide.

## Checklist
- [ ] Margin headline vs last week (vs plan only with a plan number in the data)
- [ ] margin_view and period copied; nothing derived; open ad days and missing baseline said
- [ ] Sections without data left empty and named in data_gaps
- [ ] Meta figures reconciled with Shopify, or labelled "not reconciled"
- [ ] Products ranked by contribution
- [ ] Fatigue states and hook data updated
- [ ] Experiments closed with decision rule applied
- [ ] ≤ 3 priorities tied to the calendar
- [ ] Data gaps stated
