---
name: q4-pacing
description: Apply Homefy's Q4 2026 ad pacing by phase - October learning (holiday ads live by mid-October), Halloween to Oct 31, pre-sale Nov 1-19, Black Friday versions live by Nov 20, freeze Nov 20 to Dec 1 (no structural changes or live-ad edits), Black Friday Nov 27, Cyber Monday Nov 30 with new ads, December gifting until per-product cutoffs. Use in every ad plan and budget proposal from October to December.
---

# Q4 pacing (2026)

## Calendar (from knowledge/calendar/2026-q4.yaml; the file wins if they differ)
| Phase | Dates | Ads goal |
| --- | --- | --- |
| Learning | now → Oct 15 | Get BFCM hero products' concepts live in testing; scaling campaign for current winners |
| Halloween | → Oct 31 | Halloween offer ads end exactly with the offer |
| Build | Oct 16 → Nov 19 | 2-4 new concepts/week; pick BF heroes by CPA vs break-even; pre-sale/early-access ads from Nov 1 |
| BF ready | by Nov 20 | BF version ads uploaded as NEW ads and live ≥ 7 days before Nov 27 |
| Freeze | Nov 20 → Dec 1 | No new campaigns or ad sets, no edits to live ads; only pauses and budget changes within policy |
| Black Friday | Nov 27 | Peak budgets within envelope × multiplier |
| Cyber Monday | Nov 30 | Separate CM ads, created before Nov 29 (scheduled) |
| December gifting | Dec 2 → per-product cutoff | Gift angle, cutoff end cards; stop Christmas ads per product at cutoff |
| Post-cutoff | cutoff → Dec 31 | Gift cards / New Year angle, lower budgets |

## Rules
1. Use peak CPM (limits.season.cpm_multiplier, default 1.3) for plans touching
   Nov 20-Dec 1. Expected CPA must stay ≤ break-even with it.
2. Anything new for BF/CM must be proposed early enough for Auditor PASS by Nov 18
   and paused upload by Nov 19.
3. During the freeze, allowed proposals: pause (rule-based), budget changes ≤ the
   policy step, turning on pre-scheduled BF/CM ads. Not allowed: new ad sets, audience
   changes, creative edits, optimization changes.
4. Cyber Monday ads are new ads with their own creative; never edit BF ads into CM.
5. Products whose Christmas cutoff falls before Dec 1 get their gift ads scheduled to
   end at the cutoff.
6. Budget pacing on BF and CM: front-load the offer launch morning (US Eastern), keep
   ≥ 25% of the day's planned budget for the evening; never exceed the account cap.
7. Write the phase and the days to the next milestone in season_notes.

## Steps
1. Determine today's phase and next milestones with dates and days remaining.
2. Check each plan item against the phase rules; move or remove what violates them.
3. Add the BF/CM schedule items with deadlines for the owner's approval cards.

## Checklist
- [ ] Phase computed from today's date and the calendar file
- [ ] Peak multiplier used in the freeze window
- [ ] BF ads live ≥ 7 days before Nov 27
- [ ] No freeze violations
- [ ] CM ads new and scheduled before Nov 29
- [ ] Gift ads end at each product's cutoff
