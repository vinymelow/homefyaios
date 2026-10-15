---
name: weekly-retro
description: Write Homefy's Sunday weekly retro for Alfred's Monday briefing - contribution margin and MER vs last week and plan, winners and losers by product and concept, funnel and fatigue findings, experiments closed with results, lessons proposed, next week's priorities with the Q4 calendar. Use every Sunday (store time, America/Denver).
---

# Weekly retro

## Period
Monday 00:00 to Sunday 23:59, America/Denver (store day). Compare with the previous
week and, from Nov 1, with the season plan.

## Sections (in this order)
1. **Headline** — one sentence: contribution margin this week vs last week and vs plan.
2. **Money** — revenue (Shopify), orders, AOV, COGS + shipping, fees, ad spend, CM,
   CM %, MER (revenue ÷ total ad spend), break-even MER. Every number vs last week.
3. **Products** — top 3 and bottom 3 by contribution (not revenue); for each, one line
   why (funnel-diagnosis).
4. **Creative** — concepts launched, concepts that reached CPA ≤ target, fatigue
   states (fatigue-diagnosis), hook types that won (update proposal for
   knowledge/frameworks/hook-library.md with measured hook rates).
5. **Experiments** — closed (result vs decision rule), running (days left), proposed.
6. **Lessons** — only from closed experiments with a result; scope and confidence.
7. **Customers** — top questions/complaints/return reasons (if data), FAQ or page
   proposals.
8. **Next week** — 3 priorities max, tied to the calendar (days to next milestone),
   and the cards the owner will need to decide.
9. **Data gaps** — tools that failed, metrics missing, tracking divergence.

## Rules
- Contribution margin first; ROAS only with margin context.
- Sample sizes for every rate; "not enough data" when below thresholds.
- No lesson from a single day or ad.
- Halloween week and BFCM week are compared with plan, not treated as baselines.
- Before section 2, run ads-measurement-integrity on the week's Meta numbers. If the
  verdict is not_trusted or unknown, label every Meta figure "not reconciled" (with its
  attribution window), and keep conclusions that rest only on Meta out of the lessons.
- Keep the Portuguese summary for Alfred to 3 lines: what happened, why, what next.

## Output
InsightReport with period = last week, plus `alfred_summary_pt` (3 lines) and
`kb_change_proposals` (e.g. hook-library rates, fatigue thresholds).

## Checklist
- [ ] Margin headline vs last week and plan
- [ ] Meta figures reconciled with Shopify, or labelled "not reconciled"
- [ ] Products ranked by contribution
- [ ] Fatigue states and hook data updated
- [ ] Experiments closed with decision rule applied
- [ ] ≤ 3 priorities tied to the calendar
- [ ] Data gaps stated
