---
name: delivery-promise-check
description: Verify every shipping or delivery promise in Homefy content against the slowest supplier range in shipping_policy.md, the FTC Mail Order Rule, and the product's Christmas cutoff (US supplier Dec 17 minus processing; overseas Dec 24 minus processing and transit minus 2 days). Use whenever content mentions shipping time, delivery dates, "arrives by" or Christmas.
---

# Delivery promise check

## The rules behind it
- FTC Mail, Internet or Telephone Order Merchandise Rule: a seller must have a
  reasonable basis to expect to ship within the time it states; if it states no time,
  within 30 days. If it cannot ship on time, it must notify the buyer and offer the
  choice to agree to the delay or cancel for a prompt refund (details in the
  delay-notice skill and knowledge/compliance/ftc-mail-order.md). Note the rule is
  about shipping time; Homefy also requires a reasonable basis for any delivery time
  it states.
- Homefy rule: every promise uses the slowest range for the product's supplier in
  knowledge/ops/shipping_policy.md (max processing + max transit), in business days.
- USPS 2026 holiday: Ground Advantage recommended last ship date for Christmas
  delivery in the contiguous US is Dec 17.

## Christmas cutoff (per product)
- US-shipping supplier: last order date = Dec 17 − max processing days (business days).
- Overseas supplier: last order date = Dec 24 − (max processing + max transit) − 2 days
  buffer (count calendar days unless the policy says business days; be conservative).
- Before the cutoff: "Order by {date} for Christmas delivery" is allowed.
- After the cutoff: no Christmas delivery promise or implication ("perfect last-minute
  gift" is an implication). Use "Arrives after the holidays" or remove.

## Signals to find
"ships in", "delivered in", "arrives by", "fast shipping", "free 2-day", "get it by",
"in time for Christmas/the holidays", "last-minute gift", "express", dates, delivery
estimates in emails, SMS and ads.

## Steps
1. Find the product's supplier and its ranges in shipping_policy.md. If missing:
   BLOCK any promise (fix needs a fact we do not have).
2. Compute the slowest promise: processing max + transit max.
3. Compare each signal. Faster than the slowest range = BLOCK. "Fast" without a number
   = REWORK (replace with the range).
4. If the content date is in Nov-Dec, compute the Christmas cutoff and check holiday
   language against it, considering the send/publish date and how long the content
   stays live (an ad running past the cutoff with a Christmas promise = BLOCK unless
   it is scheduled to stop before the cutoff).
5. Write the exact replacement line.

## Example (illustrative)
Supplier CN-02: processing 1-3, transit 8-15 business days → promise "Ships in 1-3
business days; delivery in 9-18 business days." Christmas cutoff: counting 18
business days back from Thu Dec 24, 2026 lands on Mon Nov 30; minus 2 days buffer =
Sat Nov 28 → use Fri Nov 27 (Black Friday itself). So this product can carry
"order by Nov 27 for Christmas" in Black Friday content, and a Cyber Monday email on
Nov 30 saying "still time for Christmas" for it = BLOCK. Slow overseas suppliers lose
the Christmas promise around Black Friday; say so in BFCM creative and email.

## Output (AuditVerdict issues)
rule_id `C4-range|C4-xmas|C4-missing`, check C4, severity block or medium, location,
quote, evidence (policy range, cutoff date), fix.

## Checklist
- [ ] Supplier range found; missing = BLOCK
- [ ] Every promise ≤ slowest range claim
- [ ] Christmas language checked against the per-product cutoff and the live window
- [ ] Replacement text given
