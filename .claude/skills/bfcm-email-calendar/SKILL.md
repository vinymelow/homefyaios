---
name: bfcm-email-calendar
description: Plan and maintain Homefy's Q4 2026 Klaviyo send calendar - flows live before November, early-access list growth in October, gift guide, VIP early access, Black Friday, Cyber Monday (different message and products), December shipping-cutoff sends, with segments, exclusions, send times and frequency caps. Use to plan Q4 email/SMS and to decide which message comes next.
---

# BFCM email and SMS calendar

> Parked (RECONCILIATION G-179, G-206): no agent loads this skill today. The Retention
> Writer writes email flows only; this skill returns to its list when the owner reopens
> the scope, and its Output section must then be rewritten to the RetentionDraft contract.

## Principles (summarized from Klaviyo's BFCM 2026 checklist and Triple Whale)
Grow email and SMS lists in October with a clear reason to join (early access, gift
guide) and separate consent per channel; have core flows live before November; send
early access to VIPs first; give Black Friday and Cyber Monday different messages;
use SMS only for urgent, true moments, respecting quiet hours; run seasonal flows for
delivery questions and returns.

## Flows (must be live before Nov 1)
| Flow | Trigger | Messages |
| --- | --- | --- |
| Welcome + early-access invite | List sign-up | 3 emails over 5 days (early-access-flow) |
| Abandoned checkout | Checkout started, no order, 1 h | Email 1 h, email 24 h; SMS 1 h only with SMS consent |
| Abandoned cart / browse | Added to cart or viewed product, no checkout | Email 2 h (cart) / 4 h (browse), 1 follow-up |
| Post-purchase | Order paid | Thank-you + delivery expectations; use tips on delivery; review request 7 days after delivery |
| Shipping delay | Order not shipped within promised time | delay-notice skill |

## Campaign calendar 2026 (dates from knowledge/calendar/2026-q4.yaml)
| Date | Message | Segment | Channel | Notes |
| --- | --- | --- | --- | --- |
| Oct 8-31 | Early-access list invite (on-site form, welcome flow, 1 campaign mid-Oct) | Engaged 90 d, not on early-access list | Email | Reason to join: early access to BF offer |
| ~Oct 20-25 | Halloween offer last days (only if an active offer with end date exists) | Engaged 60 d | Email | Ends Oct 31 exactly |
| Oct 27-29 | Gift guide by recipient | Engaged 120 d | Email | No discount needed; delivery-friendly products first |
| Nov 1-19 | Weekly value email (organization tips, gift ideas) | Engaged 90 d | Email | Keeps sender reputation warm before peak volume |
| Early access open (date per active.yaml) | VIP early access | Customers + early-access list | Email + SMS (consent) | VIPs first, then list 24 h later |
| Nov 27 | Black Friday launch | Full engaged list, exclude early-access buyers of same products | Email + SMS (consent) | Offer and end time exactly |
| Nov 28-29 | BF reminder (new content, not a resend) | Non-openers + clickers no purchase | Email | |
| Nov 30 | Cyber Monday | Full engaged list | Email + SMS (consent) | Different hero products and words |
| Dec 1-cutoffs | Christmas delivery deadlines by product | Engaged 120 d | Email (+1 SMS near the main cutoff) | shipping-cutoff-messaging |
| After cutoffs | "Arrives after the holidays" / gift card | Engaged | Email | No Christmas promise |

## VIP early-access campaign (moved here from early-access-flow, G-206)
- Segments: VIP first (a rule the owner sets in Klaviyo, for example repeat customers),
  then the early-access list 24 h later, then everyone at the Black Friday launch.
- The subject states the real benefit ("Your early access is open"). The body states
  exactly when access opens and closes (with time zone), which products, the offer terms
  and any code, all from offers/active.yaml.
- Sign-up form copy: what they get and when, never a discount amount that is not in
  offers/active.yaml; email and SMS consent are separate, SMS unchecked by default.

## Rules
- Frequency cap: ≤ 1 marketing email per day per person except BF and CM (≤ 2);
  ≤ 4 marketing SMS per week in peak, ≤ 1 per day.
- Use engaged segments (opened/clicked in 60-120 days) in peak to protect
  deliverability; never mail the full unengaged list for the first time in November.
- Send times in the recipient's local time where Klaviyo supports it; otherwise US
  Eastern morning.
- Each campaign has a different message; never resend the same email with a new
  subject line (resend to non-openers only with new content).
- Offers and deadlines only from offers/active.yaml; if the BF/CM offer is not filled
  in yet, mark the calendar item BLOCKED with the owner action.

## Output
Array of RetentionDraft headers (no bodies yet) with dates, segments, exclusions,
channels and blockers; then draft each one on request or as its date approaches
(14 days ahead).

## Checklist
- [ ] Core flows live before Nov 1
- [ ] Early-access list growth running in October
- [ ] VIP first, list after
- [ ] BF and CM different messages and products
- [ ] Engaged segments and frequency caps applied
- [ ] Blockers raised for missing offers
