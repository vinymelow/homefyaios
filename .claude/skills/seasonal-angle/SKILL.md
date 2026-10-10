---
name: seasonal-angle
description: Add the right seasonal frame for Homefy's Q4 2026 phases - Halloween (to Oct 31), pre-sale and early access (Nov 1-26), Black Friday (Nov 27), Cyber Monday (Nov 30), December gifting with per-product Christmas cutoffs - without inventing urgency. Use whenever knowledge/calendar/2026-q4.yaml shows an active or upcoming phase.
---

# Seasonal angle

## Read first
knowledge/calendar/2026-q4.yaml (phases and dates), offers/active.yaml (what is
really on sale), the product's Christmas cutoff (margin engine or computed per
delivery-promise rules), categories/seasonal-holiday.md.

## Phases and frames
| Phase | Dates (2026) | Frame | Copy moves | Do not |
| --- | --- | --- | --- | --- |
| Halloween | to Oct 31 | Hosting and decorating; "get the house ready"; seasonal storage | Halloween offer line only if in active.yaml; party-prep use cases for home/kitchen | Halloween urgency after Oct 31; costumes or IP characters |
| Early access / pre-sale | Nov 1 - Nov 26 | "Shop before the rush", gift planning | Early-access list invite; real early prices only if in active.yaml | "Black Friday prices" before the offer exists |
| Black Friday | Nov 27 (offer window per active.yaml) | Biggest real offer of the year; gifts for the list | Offer + end time exactly as the file | Same creative/message reused for Cyber Monday |
| Cyber Monday | Nov 30 | A distinct offer or distinct products; "last of the weekend" only if true | Different hero products and words than BF | Editing BF ads into CM ads |
| December gifting | Dec 1 - cutoff | Who buys is not who uses: "for the one who...", gift by recipient | Delivery-by-Christmas line only before the product's cutoff | Promising Christmas delivery after the cutoff |
| After cutoff | cutoff - Dec 31 | "Arrives after the holidays"; gift card or New Year organization | State delivery plainly | Any implied holiday delivery |

## Gift framing (Q4)
- Name the recipient and the moment: "for the friend who just moved", "for the
  mom who runs the kitchen". Persona must fit the product facts.
- Buyer objections change: gift-ready? arrives on time? easy returns for the
  recipient? Answer only with facts (packaging, delivery window, returns policy).

## Steps
1. Find today's phase and the next one (with days remaining).
2. If the next phase starts within 21 days, also prepare its frame as a second version.
3. Write the season_frame: one sentence, plus which fields change (headline,
   subheadline, one benefit, offer line, FAQ about delivery).
4. Add the per-product delivery line from the cutoff rules.

## Checklist
- [ ] Phase taken from the calendar file, not assumed
- [ ] Offer and end time exactly as in active.yaml
- [ ] Black Friday and Cyber Monday versions differ
- [ ] Christmas delivery only before the product's cutoff
- [ ] Gift persona consistent with facts
