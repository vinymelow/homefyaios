---
name: seasonal-angle
description: Add the right seasonal frame for Homefy's Q4 2026 phases - Halloween (to Oct 31), pre-sale and early access (Nov 1-26), Black Friday (Nov 27), Cyber Monday (Nov 30), December gifting with per-product Christmas cutoffs - without inventing urgency. Use whenever knowledge/calendar/2026-q4.yaml shows an active or upcoming phase.
---

# Seasonal angle

## Read first
get_calendar (today's store date and `currentPhases`; the dates below are a reading
aid, the tool is the source), get_active_offers (what is really on sale now),
get_christmas_cutoff (the product's last order date; never compute it yourself) and,
for seasonal products, get_category_rules with "seasonal holiday". In manual mode:
knowledge/calendar/2026-q4.yaml, offers/active.yaml and the cutoff table in
ops/shipping_policy.md.

Several phases are internal (learning, build, bf_ready, freeze, post_bfcm_review):
they organize ads and reviews and never change customer copy. Only the phases in the
table below produce a season_frame.

## Phases and frames
| Phase | Dates (2026) | Frame | Copy moves | Do not |
| --- | --- | --- | --- | --- |
| Halloween | to Oct 31 | Hosting and decorating; "get the house ready"; seasonal storage | Halloween offer line only if in active.yaml; party-prep use cases for home/kitchen | Halloween urgency after Oct 31; costumes or IP characters |
| Early access / pre-sale | Nov 1 - Nov 26 | "Shop before the rush", gift planning | Early-access list invite; real early prices only if in active.yaml | "Black Friday prices" before the offer exists |
| Black Friday | Nov 27 (offer window per active.yaml) | Biggest real offer of the year; gifts for the list | Offer + end time exactly as the file | Same creative/message reused for Cyber Monday |
| Cyber Monday | Nov 30 | A distinct offer or distinct products; "last of the weekend" only if true | Different hero products and words than BF | Editing BF ads into CM ads |
| December gifting | Dec 2 - cutoff | Who buys is not who uses: "for the one who...", gift by recipient | Delivery-by-Christmas line only before the product's cutoff | Promising Christmas delivery after the cutoff |
| After cutoff | cutoff - Dec 31 | "Arrives after the holidays"; gift card or New Year organization | State delivery plainly | Any implied holiday delivery |

## Gift framing (Q4)
- Name the recipient and the moment: "for the friend who just moved", "for the
  mom who runs the kitchen". Persona must fit the product facts.
- Buyer objections change: gift-ready? arrives on time? easy returns for the
  recipient? Answer only with facts (packaging, delivery window, returns policy).

## Decide
1. Take today's customer-facing phase from get_calendar. None: season_frame is null
   and nothing seasonal is written.
2. The product page is evergreen: it stays live after the phase ends. So on the PAGE a
   seasonal frame is a gift or occasion use case and a FAQ answer backed by facts,
   never a dated promise, unless an active offer returned by get_active_offers carries
   the date. The ad blocks may carry the frame more openly, inside the same rules.
3. A product that is not seasonal and has no fact supporting a gift or occasion use:
   season_frame null. Do not force a season onto it.
4. One CopyDoc holds one version. If the next phase starts within 21 days, name it in
   strategy.rationale so the owner can ask for that version; do not write two.
5. strategy.season_frame = the phase id plus a few words, 80 characters at most
   ("presale: gift planning for a new home"). Say in the rationale which fields carry
   the frame.
6. Christmas: a delivery promise needs get_christmas_cutoff to return defined=true and
   today on or before lastOrderDate, and then only the line "Order by {date} for
   Christmas delivery". Otherwise write nothing about arriving for Christmas, and no
   hint of it ("last-minute gift", "under the tree", "in time for the holidays").

## Checklist
- [ ] Phase taken from get_calendar, not assumed; internal phases ignored
- [ ] Offer and end time only from get_active_offers
- [ ] No dated or holiday-delivery promise on the page without the tool behind it
- [ ] Black Friday and Cyber Monday versions differ
- [ ] Gift persona consistent with facts; season_frame null when nothing fits
