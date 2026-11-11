---
name: shipping-cutoff-messaging
description: Write Homefy's delivery and Christmas cutoff messages per product - "order by" lines, December deadline emails and SMS, post-cutoff "arrives after the holidays" versions, and FAQ answers - using each product's computed cutoff and the slowest supplier range. Use for every message from Nov 1 that mentions delivery, gifting or Christmas.
---

# Shipping cutoff messaging

> Parked (RECONCILIATION G-179, G-206): no agent loads this skill today. The Retention
> Writer writes email flows only; this skill returns to its list when the owner reopens
> the scope, and its Output section must then be rewritten to the RetentionDraft contract.

## Cutoff formulas (same as the margin engine and the Auditor)
- US-shipping supplier: last order date = Dec 17 (USPS Ground Advantage recommended
  date for 2026) − max processing days.
- Overseas supplier: last order date = Dec 24 − (max processing + max transit) − 2
  days buffer, counted conservatively.
Use the engine's value (get_christmas_cutoffs) when available; recompute only to check.

## Messages
| When | Message | Per product |
| --- | --- | --- |
| BF/CM emails | Gift-delivery line: "Order by {date} for Christmas delivery" for products still before cutoff | yes |
| Early December | "Christmas delivery deadlines" email: products grouped by cutoff date, earliest first | yes |
| 2-3 days before a group's cutoff | Reminder email (+ 1 SMS for the main group, consent only) | yes |
| Day after a group's cutoff | Remove those products from gift messages; replace with "arrives after the holidays" or alternatives still before cutoff | yes |
| After all cutoffs | Gift card (if the store has one) / New Year organization | — |

## Writing rules
- Always a date, never "soon" or "in time" alone: "Order by Fri, Dec 4".
- Say the delivery range as in shipping_policy.md (business days) when relevant.
- Never imply guaranteed delivery; "for expected delivery by Christmas" if the
  policy has variability; never "guaranteed by Christmas" unless the owner set a
  guaranteed service.
- Product-level honesty: if one item in a gift guide has passed its cutoff, it either
  leaves the guide or carries "arrives after Dec 25".
- FAQ line for PDP and emails: "When will it arrive?" answered with the range and the
  cutoff date.

## Example (illustrative)
Group A (US warehouse, processing ≤ 2 days): cutoff Dec 15.
Group B (overseas, 1-3 + 8-15 business days): cutoff Nov 27.
Dec 1 email: "Still time for Christmas: these ship from our US warehouse — order by
Tue, Dec 15." Group B products appear only with "Arrives after the holidays."

## Output
RetentionDraft with `cutoff_refs: [{"handle": "", "cutoff": "YYYY-MM-DD", "source": "engine|computed"}]`
and checks.cutoff_verified = true.

## Checklist
- [ ] Every delivery line has a date from the cutoff data
- [ ] No product promised after its cutoff
- [ ] No "guaranteed" unless real
- [ ] Gift guides re-checked the day after each cutoff
