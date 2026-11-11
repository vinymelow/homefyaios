---
name: urgency-truth-check
description: Verify every urgency, scarcity and pricing signal in Homefy content and product fields - countdowns, "only X left", "selling fast", "ends tonight", compare-at prices, "X people viewing", BOGO text - against real inventory and offers/active.yaml, including the vendor field and tags. Use in every audit and every catalog sweep.
---

# Urgency truth check

## Why
The FTC treats false low-stock messages, countdown timers that reset or have no real
deadline, and "was" prices that were never charged as deceptive design. In 2026 there
was action against stores for this in Italy (fine), the UK (court ruling) and
Singapore. Real urgency sells; fake urgency is a liability and erodes trust.

## What counts as an urgency or scarcity signal
- Time: "ends tonight", "today only", "last chance", "limited time", "48 hours",
  countdown timers, "sale ends in", dates.
- Stock: "only N left", "low stock", "almost gone", "selling fast", "back in stock
  soon", stock bars.
- Demand: "N people are viewing", "N sold in the last hour", "trending".
- Price: compare-at / "was" / strikethrough prices, "% off", "save $X".
- Offers: "BOGO", "Buy 5 pay for 3", "free gift", "free shipping".

## Where to look (all of them)
title, vendor field, product type, tags, description HTML, variant names, image text
and alt, ad text and on-screen text, script lines, email subject/preview/body, SMS,
theme badges if exposed by the product data.
Homefy-specific known issue: 18 products had "Only N left in stock!" in the vendor
field while real inventory was in the tens of thousands, and offers like
"BUY 1 GET 1 FREE" lived in the vendor field. Vendor must be "Homefy".

## Rules to apply
| Signal | Allowed only if |
| --- | --- |
| Time-limited offer | get_active_offers returns the offer now, it has an end, and the exact phrase is in its `urgencyAllowed` (file: `ends`, `urgency_allowed`) |
| "Limited time" without a date | Never |
| Countdown timer | It counts to the real `ends` of an active offer and does not reset per visitor |
| Stock count / low stock | Real sellable inventory for that variant (Shopify) is ≤ the number stated and the number is updated automatically; dropship "inventory" placeholders (e.g. 53,104) are not real stock |
| Demand counters | Never (we have no verified real-time source) |
| Compare-at price | It is a price the product was actually offered at, in good faith, for a reasonable recent period; if not provable, remove it |
| Offer text (BOGO etc.) | A real Shopify discount or automatic discount implements it at checkout and it is in active.yaml |
| "Free shipping" | Store shipping settings give free shipping for that product/cart |

## Steps
1. Extract all signals with location and quote.
2. For each, get the evidence from the tools: get_active_offers (the offers active
   now, with `endsAt` and `urgencyAllowed`; an EXAMPLE or TODO entry of the file is
   not an offer) and get_shopify_product (vendor, tags, price and `inventoryQty` per
   variant). No tool gives price history or the compare-at price: a "was" price
   cannot be proven, so it fails unless an active offer states it. A product not yet
   in Shopify has no real stock: every stock signal fails.
3. Decide per signal. It is either backed by that evidence (not an issue) or it is an
   issue. Every C3 issue blocks: there is no REWORK for urgency, scarcity or pricing
   signals, even when the fix is a one-word removal.
4. Write the fix: exact replacement text or "remove", plus the Shopify field action
   when the problem is in a store field (e.g. "Set vendor to Homefy", "Create
   automatic discount BXGY for Sleepfy"). Store fields are fixed by the owner, not by
   a rewrite of the page.

## Output (AuditVerdict issues)
rule_id `C3-time|C3-stock|C3-demand|C3-price|C3-offer`, check C3, severity block,
location (`vendor`, `tags[2]`, `title`, or the place in the page), quote, evidence
("inventory 53,104"; "no active offer"), fix.

## Checklist
- [ ] Vendor field and tags checked, not only copy
- [ ] Every time signal matched to an active offer with end date and allowed phrase
- [ ] Every stock signal matched to real variant inventory
- [ ] No demand counters
- [ ] Compare-at prices proven or removed
- [ ] Offer text implemented at checkout
