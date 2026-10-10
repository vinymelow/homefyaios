# Dark patterns: urgency, scarcity and pricing

Loaded by: A3, A4, A5, A9 · Owner: you (+ legal adviser) · Review: twice a year
Operational summary in our words; not legal advice.

## What regulators treat as deceptive
- **False scarcity**: "only N left" or low-stock warnings that do not reflect real
  inventory.
- **False urgency**: countdown timers that reset, have no real deadline, or restart
  after the "end"; "sale ends today" when it does not.
- **Fake demand / social proof**: "N people viewing", "N bought in the last hour"
  without a real source.
- **Fictitious former prices**: "was $59.99, now $29.99" when $59.99 was never a real,
  good-faith price for a reasonable period (FTC Guides Against Deceptive Pricing,
  16 CFR Part 233).
- **Drip pricing / hidden fees** revealed only at checkout.
- **Hard-to-cancel or confusing choices**, pre-checked boxes for add-ons.
In 2026 there were actions against stores for these practices in Italy (fine), the UK
(court ruling) and Singapore; the FTC has published staff work on dark patterns
("Bringing Dark Patterns to Light", 2022).

## Homefy rules
| Signal | Allowed only if |
| --- | --- |
| Deadline | Offer in offers/active.yaml, active, with `ends`; exact phrase in `urgency_allowed` |
| Countdown | Counts to that real `ends`; same for every visitor; disappears at the end |
| Low stock | Real sellable inventory of that variant; number updates automatically |
| Demand counters | Never |
| Compare-at price | A real prior price you can document; otherwise remove it |
| Offer badges | Implemented at checkout (Shopify discount) and in the offers file |
| Fees | Shipping cost and delivery time visible on the product page |

## Known Homefy issues (store read 2026-10-08)
- 18 products with "Only N left in stock!" in the vendor field while inventory was in
  the tens or hundreds of thousands (e.g. Cablefy "18 left" with 53,104 in stock;
  Thermal Socks "22 left" with 242,718). Fix: vendor = "Homefy" on all products.
- Offers in the vendor field ("BUY 1 GET 1 FREE" on Sleepfy, "BUY 5 PAY FOR 3" on
  Silicone Lid). Fix: real Shopify discounts + offers file, or remove.

## Sources
FTC, "Bringing Dark Patterns to Light" (staff report, 2022); 16 CFR Part 233; Revision
Legal and Arnall Golden Gregory summaries; Baker McKenzie on Italy's 2026 AGCM fine.
