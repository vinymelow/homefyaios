---
name: delay-notice
description: Write the Homefy shipping delay notice required when an order will not ship within the promised time (or 30 days if no time was stated) - new expected ship date, the customer's choice to accept the delay or cancel for a full prompt refund, and how to choose - per the FTC Mail, Internet or Telephone Order Rule. Use for every delayed order or group of orders.
---

# Delay notice (FTC Mail Order Rule)

> Parked (RECONCILIATION G-179, G-206): no agent loads this skill today. The Retention
> Writer writes email flows only; this skill returns to its list when the owner reopens
> the scope, and its Output section must then be rewritten to the RetentionDraft contract.

## The rule, operationally (see knowledge/compliance/ftc-mail-order.md; not legal advice)
- Ship within the time stated, or within 30 days if no time was stated.
- If you cannot, notify the buyer before the promised time passes, give a revised
  shipping date, and offer the option to agree to the delay or cancel for a prompt
  full refund.
- The first notice gives a definite revised ship date or says one cannot be given
  (then with the reason), explains the right to cancel, and offers a free way to cancel.
- Revised date 30 days or less after the original: the notice must say that not
  responding counts as agreeing to the delay.
- Revised date more than 30 days later, or no date: the notice must say the order will
  be cancelled automatically if the buyer does not respond; cancel and refund if not
  shipped within 30 days of the original date without express consent.
- Renewed notice (the new date will also be missed): silence is not consent; give a
  new date or say none can be given, the right to cancel now, and that the order will
  be cancelled and refunded unless the buyer agrees to wait.
- Refunds: in cash or to the original payment method (third-party credit cards
  included) within 7 working days of cancellation; store credit or vouchers do not
  count.
- Have a reasonable basis for the new date (supplier confirmation, tracking,
  inventory) and keep the record.
Source: FTC, Business Guide to the Mail, Internet, or Telephone Order Merchandise Rule.
Confirm specifics with the owner's legal adviser; the knowledge file is the source.

## Inputs
Order(s), product, promised shipping time from the page at order date, supplier's
revised ship date and its basis, whether this is the first or a renewed delay.

## Email structure
- Subject (≤ 45 chars): plain, not alarming: "An update on your Homefy order #1234"
- First line: the news in one sentence: "Your {product} will ship later than we said."
- New expected ship date (and delivery range), and why in one honest sentence.
- The choice, with two clear buttons/links:
  - "Keep my order" (if > 30 days, required to keep it)
  - "Cancel for a full refund"
- What happens if they do nothing (per the rule above, stated plainly).
- Refund timing if they cancel.
- Apology in one line; no coupon required (owner may add one from active.yaml).
- Contact line.

## SMS (consent only, optional)
"Homefy: your order #1234 will ship later than promised (new date Dec 9). Keep or
cancel for a full refund: {link} Reply STOP to opt out"

## Rules
- Never hide the cancel option; same visual weight as "keep".
- Never imply the delay is the customer's fault or the carrier's if it is the supplier's.
- Christmas: if the new date passes the product's cutoff, say clearly it will not
  arrive by Christmas.
- Every notice is logged (order, date sent, option chosen) for the ledger.

## Output
RetentionDraft with message_type email (+ optional sms), `delay`: {order_ids,
original_promise, revised_ship_date, basis, delay_days, renewal: bool,
silence_means: "accept|cancel"}.

## Checklist
- [ ] Sent before the promised time passes
- [ ] Revised date with a basis
- [ ] Keep / cancel choice equally visible
- [ ] Silence consequence correct for ≤ 30 or > 30 days and renewals
- [ ] Free way to cancel offered
- [ ] Refund timing stated (7 working days, original payment method)
- [ ] Christmas impact stated if relevant
