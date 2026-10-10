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
offers/active.yaml, brand/guarantee.md, IntelBrief (price, landed cost, kit_only),
catalog KIT_ONLY products in the same category, EvidencePack price band and
competitors' quantity breaks.

## Allowed offer components
1. **Active offer** from offers/active.yaml for this product (code, %, BOGO, bxgy),
   with exact start/end. If none, no discount language at all.
2. **Quantity break**: 2-pack / 3-pack price, only if a real variant or Shopify
   discount exists or is proposed as a change for owner approval.
3. **Bundle**: hero + KIT_ONLY add-on that makes sense together (Fridge Storage Rack +
   Silicone Lid). Bundle price must keep CM ≥ the hero's CM in dollars.
4. **Guarantee**: exactly as brand/guarantee.md. If it says "none", write the real
   returns policy and nothing more.
5. **Free shipping**: only if the store's real shipping settings give it.
6. **Gift-ready**: only if packaging facts support it (no gift box invented).

## Steps
1. Read the active offers; filter to this product and to now.
2. If price < $25: propose a bundle or 2-pack that lands at $25-$49 with CM in dollars
   ≥ the single item's; show the math.
3. Write the offer stack: what they get, in order of value, each with fact id.
4. Write one offer line for ads (≤ 12 words) and one for the page.
5. Changes that need Shopify setup (new variant, new discount) go to
   `owner_actions` as proposals.

## Never
- Invented discounts, fake compare-at prices, "regular price" never charged.
- Deadlines not in offers/active.yaml. "Limited time" without an end date.
- Bonuses that do not exist in stock. "Free" items whose cost is hidden in shipping.
- Guarantees stronger than brand/guarantee.md.

## Output (CopyDoc.strategy.offer)
```json
{"offer_id": "OFF-HALLOWEEN-2026", "headline_offer": "15% off through Oct 31 with SPOOKY15",
 "stack": [{"item": "Fridge Storage Rack", "fact_ids": []},
           {"item": "Silicone Lid set (add-on)", "fact_ids": []}],
 "bundle": {"items": ["fridge-storage-rack", "silicone-lid"], "price_cents": 3990, "cm_cents": 2310},
 "guarantee": "30-day returns (as in returns_policy.md)",
 "owner_actions": ["Create bundle variant 'Rack + Lids' at $39.90"]}
```

## Checklist
- [ ] Every discount and date exists in offers/active.yaml
- [ ] Bundle math shown; CM in dollars not reduced
- [ ] Guarantee matches the file word for word in meaning
- [ ] Value levers use facts only
- [ ] Shopify changes listed as owner actions
