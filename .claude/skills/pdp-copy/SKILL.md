---
name: pdp-copy
description: Write the full product page copy and ad copy blocks for a Homefy product in the CopyDoc structure - headline, subheadline, benefits, how it works, use cases, objection answers, FAQ, shipping and guarantee lines, CTA, SEO title and meta, ad headlines by awareness and primary texts - every line tied to fact ids. Use after awareness-copy and offer-builder.
---

# PDP copy

## Field rules
| Field | Limit | Rule |
| --- | --- | --- |
| headline | ≤ 80 chars | The promise for the chosen awareness level; same promise as the ad |
| subheadline | ≤ 160 chars | What it is + the mechanism or key spec |
| benefits | 3-6, ≤ 90 chars each | Outcome first, then the fact: "See everything at once — slides out 10 in on rails" |
| how_it_works | 3 steps, ≤ 70 chars each | Only for products with a use process |
| use_cases | 2-5 | Where and who: "Small apartment fridges", "Dorm mini-fridge" (facts permit) |
| objections | top 3-5 from EvidencePack | Answer with a fact; if no fact, leave it out and list it in facts_needed |
| faq | 3-8 | Real questions buyers ask (review-mining questions first) |
| shipping_line | 1 | From shipping_policy.md, slowest range, business days |
| guarantee_line | 1 or null | From brand/guarantee.md only |
| cta | ≤ 25 chars | Plain action: "Add to cart", "Get yours" |
| seo.title_tag | ≤ 60 chars | Generic product name + key attribute + Homefy |
| seo.meta_description | ≤ 155 chars | What it is, key spec, shipping line |

## Writing rules
- Grade 6-8 reading level. One idea per sentence. Second person.
- Concrete beats abstract: numbers with units, materials, counts.
- Inches first, centimeters in parentheses; pounds then kilograms.
- Customer phrases from EvidencePack can shape wording; never present them as quotes.
- Banned words list in knowledge/brand/forbidden_claims.md applies to every field.
- Beauty/wellness: appearance, cleansing, comfort, routine only.
- No urgency anywhere unless offers/active.yaml allows the exact phrase.

## Ad copy blocks
- headlines_by_awareness: 3 per level (problem_aware, solution_aware, product_aware),
  ≤ 40 chars each, consistent with the page headline.
- primary_texts: short (≤ 125 chars, fits above "See more"), medium (2-3 lines),
  long (5-8 short lines: problem, mechanism, proof, offer, CTA).
- Each primary text ends with one CTA and, if an offer is active, the offer line.

## Example (Fridge Storage Rack, problem-aware; fact ids abbreviated)
- headline: "Stop digging through your fridge" 
- subheadline: "A pull-out rack that turns one crowded shelf into two you can see." [F03, F05]
- benefits: "See the back of the shelf — slides out on rails" [F05];
  "Fits 12 in deep shelves — 12.6 x 4.3 x 3.1 in" [F03]
- shipping_line: "Ships in 1-3 business days; delivery in 7-12 business days." [shipping_policy]
- primary_text short: "One crowded shelf, now two you can actually see. Slides out on rails."

## Output
CopyDoc.page and CopyDoc.ad_blocks as in the agent's output contract; every benefit,
use case, objection answer and FAQ answer carries fact_ids.

## Checklist
- [ ] All length limits respected
- [ ] Every claim line has fact ids
- [ ] Headline = ad promise (message match)
- [ ] Shipping line from policy, slowest range
- [ ] No banned words, no medical verbs, no unapproved urgency
- [ ] Dropped claims listed with reasons
