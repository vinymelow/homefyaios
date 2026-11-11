---
name: offer-builder
description: Build an honest Homefy offer from what actually exists - active offers, quantity breaks, bundles with KIT_ONLY products, the real guarantee - raising perceived value with the value equation (outcome, likelihood, time, effort) instead of inventing discounts or deadlines. Use for every product page, ad offer line and campaign.
---

# Offer builder

## The idea (summarized in our words; source: Alex Hormozi, $100M Offers)
Perceived value rises with the dream outcome and the buyer's confidence they will get
it, and falls with the time it takes and the effort it costs. Instead of cutting price,
add things that raise value. For a physical product that means:
| Lever | For a Homefy product |
| --- | --- |
| Dream outcome ↑ | Show the end state: the organized fridge, the clear counter |
| Likelihood ↑ | Proof: live demo, measurements, real review count, honest returns |
| Time ↓ | "Set up in 2 minutes" (only if a fact), delivery window stated plainly |
| Effort ↓ | "No tools", "no drilling" (only if facts), what's in the box |

## Inputs
get_active_offers (the only source of discounts and deadlines; an offer with status
EXAMPLE or TODO in the file is not active and the tool does not return it),
get_returns_policy and brand/guarantee.md, IntelBrief (price floor, landed cost,
kit_only), catalog_search for add-ons in the same category, EvidencePack price band and
competitors' quantity breaks. Money is integer cents in every tool; write dollars only
in customer copy, and only a price a tool returned.

## Allowed offer components
1. **Active offer** returned by get_active_offers that covers this product, with its
   exact end. If none, no discount language at all (no "sale", "% off", "save", code).
2. **Quantity break**: 2-pack / 3-pack, only if the variant already exists in the
   store. One that does not exist is a proposal for the owner, never page copy.
3. **Bundle**: hero + KIT_ONLY add-on that makes sense together (Fridge Storage Rack +
   Silicone Lid). Same rule: an existing kit is copy; a new kit is a proposal.
4. **Guarantee**: only when get_returns_policy says guaranteeActive, and then exactly
   the text of brand/guarantee.md. Otherwise the field is null and the words
   guarantee, warranty and money-back are not written anywhere.
5. **Returns**: a return window only when get_returns_policy says defined, with its
   windowDays. Otherwise no window is mentioned.
6. **Free shipping**: never, unless an active offer returned by the tool says so
   (the store's shipping rates are not defined in shipping_policy.md).
7. **Gift-ready**: only if packaging facts support it (no gift box invented).

## Steps
1. Call get_active_offers; keep only offers that cover this product.
2. If the IntelBrief says kit_only, or the price sits below the hero band of
   brand/positioning.md ("Price architecture"), look for a bundle or pack that lifts
   the order into that band (catalog_search) and propose it in one line. Do not
   compute a bundle price or a margin yourself: the margin engine and the owner set
   prices. If you name a price, it is one a tool returned.
3. Raise value with the four levers above, each tied to a fact id, in the benefits and
   the subheadline. This IS the offer when there is no discount, which is the normal
   case.
4. With an active offer: one offer line for ads (12 words or fewer) and the same line
   on the page, using only the offer's label and its urgencyAllowed phrases.
5. Anything that needs Shopify setup (new variant, new discount, new kit) goes in
   strategy.offer.bundle as a proposal and in strategy.rationale. It is not page copy.

## Never
- Invented discounts, fake compare-at prices, "regular price" never charged.
- Deadlines get_active_offers did not return. "Limited time" without an end date.
- Bonuses that do not exist in stock. "Free" items whose cost is hidden in shipping.
- Guarantees stronger than brand/guarantee.md.

## Output (CopyDoc.strategy.offer: exactly these three keys)
No active offer, no guarantee, a kit worth proposing (the usual case today):
```json
{"offer_id": null,
 "bundle": "Proposal for the owner: kit of the rack with the silicone lid set (add-on)",
 "guarantee": null}
```
With an active offer and an active guarantee: `offer_id` is the id the tool returned
and `guarantee` is the public name and the one-line coverage from brand/guarantee.md.
`bundle` has at most 120 characters, `guarantee` at most 200. There is no other key:
the offer line itself goes in the page and ad fields, the reasoning in
strategy.rationale.

## Checklist
- [ ] Every discount and date came from get_active_offers (none returned = none written)
- [ ] strategy.offer has exactly offer_id, bundle, guarantee
- [ ] Guarantee null unless guaranteeActive; then the file's text
- [ ] Value levers use facts only
- [ ] New kits, variants and discounts are proposals, not page copy
- [ ] No price or margin computed by you
