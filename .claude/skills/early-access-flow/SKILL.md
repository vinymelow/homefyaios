---
name: early-access-flow
description: Write Homefy's welcome flow with the Black Friday early-access invite, the early-access sign-up copy (on-site form, separate email and SMS consent) and the VIP early-access campaign, with exact open and close times from offers/active.yaml. Use from October until early access closes.
---

# Early-access flow

## Goal
Grow a list of people who asked to hear first about Homefy's Black Friday offer, then
reward them with real early access. The reason to join must be true: early access only
works if they really get the offer earlier.

## Sign-up copy (on-site form / landing block)
- Headline (≤ 40 chars): "Get Black Friday early"
- Body (≤ 120 chars): what they get and when, e.g. "Join the list and shop our Black
  Friday offers before everyone else." Never promise a discount amount unless it is
  in offers/active.yaml.
- Email field with consent text; SMS field as a separate, unchecked opt-in with the
  required SMS disclosure (sms-compliance).
- Success message: what happens next and when ("We'll email you when early access opens.").

## Welcome flow (3 emails)
| # | Delay | Job | Content |
| --- | --- | --- | --- |
| 1 | Immediately | Confirm and set expectations | Welcome, what Homefy is (positioning.md), when early access opens (or "in November" if no date yet), 3 bestsellers |
| 2 | Day 2 | Show the store's best | Organization or gift picks with facts; delivery line |
| 3 | Day 5 | Reason to buy now or wait | If a real welcome offer exists, present it with its terms; else reassure: early access email coming |

## VIP early-access campaign
- Segments: VIP = customers with ≥ 2 orders or top 10% by spend (Klaviyo predictive
  or rule), then the early-access list 24 h later, then everyone at BF launch.
- Subject lines must state the real benefit: "Your early access is open". Body states
  exactly: when access opens and closes (time zone), which products, the offer terms
  and any code, and delivery expectations.
- SMS (consent only): one at open, optional one before close if the close time is real.

## Rules
- All dates, codes and offers from offers/active.yaml; no file entry = write the
  generic version and flag the blocker.
- Consent per channel; never add someone to SMS from an email sign-up.
- No fake scarcity ("only 50 spots") unless a real cap exists.
- Personalize only with known fields (first name if present).

## Output
RetentionDraft objects for the form copy, the 3 welcome emails and the VIP campaign
(email + SMS), each with subject (3 options, ≤ 45 chars), preview (≤ 90), body blocks,
CTA, plain text.

## Checklist
- [ ] The promise of early access matches the real plan
- [ ] Separate email and SMS consent
- [ ] Open/close times with time zone from the offers file
- [ ] VIP before list, list before everyone
- [ ] No fake scarcity or invented discounts
