---
name: ai-discovery-faq
description: Complete a Homefy product page FAQ with the questions a shopper or their AI shopping assistant asks before buying - what it is, size and fit, what's included, materials, power, care, compatibility, shipping time, returns - answered only with facts in short self-contained sentences. Use for every product page and when re-optimizing pages for AI discovery.
---

# AI-discovery FAQ

## Why
AI assistants and search engines answer shopping questions by reading page text. A
page that states clearly what the product is, its size, what is included, and how
long shipping takes can be quoted; a page with text in images cannot. Clear FAQ also
answers the objections that stop human buyers.

## Question bank (pick the ones that apply, max 8 total with A3's FAQ)
1. What is it? (one-sentence identity: generic name + function)
2. What are the dimensions / will it fit [common space]? 
3. What's in the box?
4. What is it made of? (food-safe/skin-contact only if FACT)
5. How is it powered / how long does the battery last / how do I charge it?
6. How do I install / use / clean it?
7. Is it compatible with [common thing]? (US outlets, standard shelf, phone types)
8. How long does shipping take? Where does it ship from?
9. What if it doesn't fit or I don't like it? (returns policy)
10. Is it a good gift / does it come gift-ready? (only facts about packaging)

Prioritize: questions found in review-mining (counted) > objections > the bank.

## Answer rules
- First sentence answers directly and stands alone (it may be quoted without context):
  "The rack is 12.6 inches wide, 4.3 inches tall and 3.1 inches deep (32 x 11 x 8 cm)."
- Max 3 sentences. Facts only, with units. Name the product generically, not just "it".
- Shipping and returns answers come from the policy files, slowest range.
- Unknown answer: do not include the question; add it to facts_needed.
- No claims, no urgency, no medical language.

## Output
```json
[{"q": "Will it fit my fridge?", "a": "The rack is 12.6 inches wide and 3.1 inches deep (32 x 8 cm). It fits shelves at least 12.6 inches wide and 4.5 inches of clear height.", "fact_ids": ["F-fridge-rack-03", "F-fridge-rack-04"]}]
```

## Checklist
- [ ] Identity question answered in the first FAQ or the subheadline
- [ ] Size, contents, shipping and returns covered
- [ ] Each first sentence self-contained, with units
- [ ] Every answer has fact ids or a policy source
- [ ] ≤ 8 questions total
