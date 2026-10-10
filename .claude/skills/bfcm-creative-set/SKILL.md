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
| Evergreen winners | best 1-2 concepts (CPA < break-even) | none | already live | keep |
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
  {pre, bf, cm, gift, post}.
- Static offer creatives are fine for BF/CM (most-aware audiences); keep them honest
  and readable at thumbnail size.
- Everything for BF/CM passes the Auditor before Nov 18 so the A7 can upload paused
  drafts by Nov 20.

## Steps
1. From concept history, pick the top 2 concepts per hero product by CPA vs break-even
   (not by ROAS alone). If no winner: use the best hold-rate concept and flag risk.
2. Read active.yaml for BF and CM offers. If missing, produce the set with
   placeholders `{OFFER_PENDING}` and a blocker for the owner.
3. Write the deltas (new hooks, end cards, on-screen offer text) for each version.
4. Produce the schedule (dates above) and asset list.

## Output
CreativeBrief concepts with `seasonal_version` = pre|bf|cm|gift|post, `parent_concept_id`,
and a `schedule` array: `{version, ad_names, live_by, ends, offer_id, blocker}`.

## Checklist
- [ ] BF versions are new ads, ready by Nov 20
- [ ] CM creative different from BF and ready before Nov 29
- [ ] Offers and dates exactly from active.yaml; blockers raised if missing
- [ ] Gift versions carry per-product cutoff
- [ ] Nothing requires editing a live ad during the freeze
