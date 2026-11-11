---
name: awareness-copy
description: Decide the cold buyer's awareness level (Schwartz - unaware, problem-aware, solution-aware, product-aware, most-aware), choose the primary and backup angle from evidence, and set how copy opens and in what order. Use before writing any page, ad or email copy for a product.
---

# Awareness-level copy

## The idea (summarized in our words; source: Eugene Schwartz, Breakthrough Advertising)
Copy must start where the reader's mind already is. The less the reader knows, the
further from the product the copy must start. Our reading for Homefy: cold traffic for
almost the whole catalog knows the problem but not this solution, so most pages and
ads open with the problem and introduce the product second.

## Levels, with Homefy openings
| Level | Reader knows | Open with | Product appears | Homefy example opening |
| --- | --- | --- | --- | --- |
| Unaware | Nothing about the problem | A scene or curiosity that makes the problem visible | Late | "Count how many times you move the milk to reach the eggs." |
| Problem-aware | The problem, not the solution | The problem in their words, then the solution category | After the problem | "Fridge shelves fill up and everything ends up in a pile." |
| Solution-aware | Solutions exist, not ours | Why this kind of solution beats the others | Early, with the mechanism | "A pull-out rack uses the height your shelf wastes." |
| Product-aware | Our product, not convinced | Proof, specs, objection answers, offer | Immediately | "12.6 in wide, holds 11 lb, slides out on rails." |
| Most-aware | Wants it, waiting for a reason | The offer and the deadline (if real) | Immediately | "Black Friday: 2 racks for $49.90 through Nov 30." |

## Choosing the level
The product page serves the COLD buyer who clicked an ad. Decide in this order and stop
at the first rule that applies:
1. No EvidencePack, or its `ads` and `competitors` are empty: problem_aware (the Homefy
   default), and say in the rationale that the evidence was missing.
2. The EvidencePack shows several advertisers running this exact product for a long
   time (`ads[].days_running`, the number of `competitors`; cite them) and most of
   those ads are tagged solution- or product-aware: solution_aware. Differentiate on
   mechanism or proof.
3. `customer_language` is mostly type "problem" ("everything ends up in a pile"), not
   talk about a product type: problem_aware.
4. Nobody in the evidence names the problem at all: unaware (rare; needs a scene).
product_aware and most_aware describe retargeting, email and customers, not a cold
page. Choose one of them only when the task input or the owner asks for a page for
that audience, and know the consequence: the page layout changes (specifications and
shipping move right under the headline).
strategy.awareness uses the exact values unaware, problem_aware, solution_aware,
product_aware, most_aware.

## Choosing the angle
Allowed angles: problem/solution, transformation, convenience, aesthetics, gift,
organization, comfort, space saving, time saving.
- Primary angle = the one with the strongest evidence, in this order: an entry of
  `angle_gaps` that a product FACT can prove; then the objection with the highest
  `count` that the product beats with a fact; then the most repeated customer phrase.
- An angle with no FACT or INFERENCE behind its promise is not available, however
  strong the evidence: the page could not prove it.
- Backup angle = a different angle family, also supported by evidence and a fact.
- strategy.rationale cites the EvidencePack items; strategy.evidence_refs lists them
  (the competitor URL, the objection theme, the customer phrase), one per entry.
- No evidence at all: pick the angle the strongest fact supports and say so.

## Order of the argument by level
The order of the page SECTIONS is fixed by code (two layouts, chosen by
strategy.awareness; the Page Builder applies them). What you control is the order of
the argument inside the fields you write: headline, subheadline, the first benefit and
the ad primary texts.
- unaware / problem_aware: the headline names the problem or the result in the buyer's
  words; the subheadline introduces the product and its mechanism; the first benefit
  is the visible result; the long primary text runs problem → mechanism → proof →
  offer (if one is active) → CTA.
- solution_aware: the headline states the mechanism and why this kind of solution
  works better (never a competitor name); the first benefit is the proof.
- product_aware: the headline leads with the strongest fact (size, capacity, what is
  included); objections are answered early.
- most_aware: the offer and its real deadline first, only if get_active_offers has it.

## Message match
The ad's first line, the page headline and the email subject for the same audience
must make the same promise in similar words. Write the promise once and reuse it.

## Checklist
- [ ] Level chosen by the rules above, with the evidence cited (or its absence stated)
- [ ] Primary and backup angle from different families, each with evidence and a fact
- [ ] Headline and first benefit open the way the level asks
- [ ] product_aware or most_aware only when the page is for that audience
- [ ] One promise reused across ad headlines, page headline and primary texts
