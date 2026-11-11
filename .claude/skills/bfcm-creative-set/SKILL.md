---
name: bfcm-creative-set
description: Plan Homefy's Black Friday and Cyber Monday 2026 creative set - BF versions of the best concepts live at least 7 days before Nov 27, separate new Cyber Monday ads ready before Nov 29, December gifting and post-cutoff versions, all locked before the Nov 20-Dec 1 freeze. Use when a pre-sale, BFCM or December phase is active or starts within 21 days.
---

# BFCM creative set

## What the references say
Summarized in our words from Meta (via Social Media Today), Flighted, Darkroom,
AdMake and Common Thread.
- Meta advises having holiday ads running by mid-October so delivery learns before
  the peak.
- Lock creative in October; avoid editing live ads near the peak (edits can restart
  learning).
- Make BF versions of proven winners rather than betting peak budget on untested ideas.
- Give Cyber Monday its own creative; do not just edit the BF ad.
- Plan for higher peak CPMs (20-35% on peak days).

## The set (per hero product)
| Version | Source | Changes | Live by | Ends |
| --- | --- | --- | --- | --- |
| Evergreen winners | best 1-2 concepts (see step 1 for "best") | none | already live | keep |
| Pre-sale / early access | best concept | hook + end card: early-access invite (list sign-up) or real early price | Nov 1 | Nov 26 |
| Black Friday | best 2 concepts | new hook (offer lead) + offer end card with exact BF offer and end time | Nov 20 (≥ 7 days before Nov 27) as NEW ads | per active.yaml |
| Cyber Monday | 1 new concept or a different hero product | different words, products and visual identity from BF | created before Nov 29, scheduled | per active.yaml |
| December gifting | best gift-angle concept | gift frame + "order by {cutoff}" end card | Dec 1 | product's cutoff |
| After cutoff | gifting concept | "arrives after the holidays" / New Year organization | at cutoff | Dec 31 |

## Rules
- Every offer and end time exactly as offers/active.yaml (and the Auditor will check).
- Seasonal versions are new ads (new names), never edits of live ads.
- Christmas delivery lines per product cutoff (delivery-promise rules). For slow
  overseas suppliers the cutoff can fall on Black Friday weekend.
- Naming: `{product}_{concept}_{hook}_{season}_v{n}` with season in
  {pre, bf, cm, gift, post}. In the app the engine names each video; `naming` is informative.
- Dates already past are not planned: today comes from get_calendar. A version whose
  "live by" date has passed is listed as missed, with the next possible date, never
  backdated. What cannot pass the Auditor and be uploaded paused before the freeze
  starts is planned for after the freeze ends.
- Static offer creatives are fine for BF/CM (most-aware audiences); keep them honest
  and readable at thumbnail size.
- Everything for BF/CM passes the Auditor before Nov 18 so the A7 can upload paused
  drafts by Nov 20.

## Steps
1. Pick the concepts to version. With performance numbers in the task input (manual
   mode, from the owner or A8): the top 2 per hero product by CPA vs break-even, never by
   ROAS alone. In the app there are none: use the concepts with owner-approved videos in
   get_concept_history, say that approval (not performance) is the basis, and flag the
   risk of putting peak budget on an untested idea.
2. Read get_active_offers for the BF and CM offers. An offer that is not active (status
   TODO or EXAMPLE in offers/active.yaml, or outside its window) does not exist: write
   the version WITHOUT offer words, price or end time (`offer_id` null), and add
   `[blocker] BF offer not defined in offers/active.yaml` to `assets_needed`. Never write
   a placeholder such as "{OFFER}" into a line: a script goes to the generator as written.
3. Write the deltas (new hooks, end cards, on-screen offer text) for each version.
4. Produce the schedule (dates above) and asset list.

## Output (CreativeBrief, no new fields)
- A seasonal version is a concept with `seasonal_version` = pre|bf|cm|gift|post. A
  version of an existing concept is `type: "iteration"` with `parent_concept_id` (it
  changes the hooks and the end card, at most one dimension); the Cyber Monday concept
  is `type: "new"`.
- The schedule has no field of its own: one line per version in that concept's
  `assets_needed`, `[schedule] bf: live by 2026-11-20 as new ads; ends per offer`.
- In manual mode the same schedule also goes in the closing Portuguese lines.

## Checklist
- [ ] BF versions are new ads, ready by Nov 20
- [ ] CM creative different from BF and ready before Nov 29
- [ ] Offers and dates exactly from the active offers; no offer, no offer words, blocker raised
- [ ] No placeholder text in any line; no past date planned; no field outside the contract
- [ ] Gift versions carry per-product cutoff
- [ ] Nothing requires editing a live ad during the freeze
