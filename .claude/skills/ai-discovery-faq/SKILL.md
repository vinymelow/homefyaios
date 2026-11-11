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

## Question bank (pick the ones that apply; 8 questions in total with the CopyDoc's
FAQ and objections, which come first and are never dropped for a bank question)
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

Priority for the free slots: a question the CopyDoc's objections raise > identity,
size and contents (1-3) > the rest of the bank. If the CopyDoc already answers a
question, do not repeat it.

## Answer rules
- First sentence answers directly and stands alone (it may be quoted without context):
  "The rack is 12.6 inches wide, 4.3 inches tall and 3.1 inches deep (32 x 11 x 8 cm)."
- Max 3 sentences. Facts only, with units. Name the product generically, not just "it".
- Facts = class FACT, not superseded. An INFERENCE may support an answer only when
  the CopyDoc already uses it. Numbers exactly as the fact has them; derive nothing
  ("fits shelves at least X wide" needs a fact that says so).
- Question 8 (shipping): only when get_shipping_policy says supplierMeasured, and the
  answer is the shipping line, word for word. "Where does it ship from" only if the
  policy table says. Supplier not measured: leave the question out (the shipping
  section already says where to find the details).
- Question 9 (returns): only when get_returns_policy says defined, with its window.
  Never the words guarantee, warranty or money-back unless guaranteeActive.
- Question 10 (gift): never a delivery-for-the-holidays answer.
- Unknown answer: leave the question out and note it in validation_report.self_check
  ("FAQ: no fact for battery life"), so the owner knows which fact to add.
- No claims, no urgency, no medical language.

## Output
The Page Builder writes each pair as one FAQ item of the component library:
```html
<details><summary>How big is the rack?</summary><p>The rack is 12.6 x 4.3 x 3.1 in (32 x 11 x 8 cm).</p></details>
```

## Checklist
- [ ] Identity question answered in the first FAQ or the subheadline
- [ ] Size and contents covered when a FACT exists; shipping and returns only when the
      policy tools define them
- [ ] Each first sentence self-contained, with units
- [ ] Every answer comes from a FACT or a policy tool; gaps noted in self_check
- [ ] 3 to 8 questions in total; CopyDoc questions kept
