---
name: pdp-copy
description: Write the full product page copy and ad copy blocks for a Homefy product in the CopyDoc structure - headline, subheadline, benefits, how it works, use cases, objection answers, FAQ, shipping and guarantee lines, CTA, SEO title and meta, ad headlines by awareness and primary texts - every line tied to fact ids. Use after awareness-copy and offer-builder.
---

# PDP copy

## Field rules
"Write to" is the target for good copy; "Code rejects" is the hard limit of the
contract. Characters, not words.
| Field | Write to | Code rejects | Rule |
| --- | --- | --- | --- |
| headline | ≤ 60 | > 80, or empty | The promise for the chosen awareness level; same promise as the ads |
| subheadline | ≤ 120, 1 or 2 sentences | > 160, more than 2 sentences, or more than 35 words | What it is (the generic product name people search for) + why it matters (the mechanism or key spec). It is the only part of the description near the first screen: most people read one or two sentences |
| benefits | 3-6 items, ≤ 90 each | < 3, > 6, item > 240, no fact id | Outcome first, then the fact: "See everything at once — slides out on rails" |
| how_it_works | 3 steps, ≤ 70 each | > 6, item > 240, no fact id | Only for products with a use process; otherwise empty |
| use_cases | 2-5, ≤ 60 each | > 5, item > 240, no fact id | Where and who, as short lowercase phrases with no period: "small apartment fridges", "a dorm mini-fridge" (facts permit). The page joins them in one line ("Works well for: a, b, c."), so each must read inside that sentence |
| objections | top 3-5 of the EvidencePack by count | > 6, objection > 160, answer > 240, no fact id | Answer with a fact; no fact = leave it out and list it in facts_needed |
| faq | 3-8 | < 3, > 8, q > 120, a > 240, no fact id | Product questions buyers really ask (EvidencePack first). No shipping or returns questions: the Page Builder adds those from the policy |
| shipping_line | 1 line | > 240 | The deliveryLine of get_shipping_policy verbatim, or "Shipping and delivery details are shown at checkout." when the supplier has no measured range |
| guarantee_line | 1 line or null | > 200 | null unless get_returns_policy says guaranteeActive; then brand/guarantee.md only |
| cta | ≤ 25 | > 40, or empty | Plain action: "Add to cart", "Get yours" |
| seo.title_tag | ≤ 60 | > 70 | The words people type to find this product: generic product name + key attribute + Homefy. No invented name, no third-party brand |
| seo.meta_description | ≤ 155 | > 170 | What it is and the key spec. A shipping time only if the supplier range is measured |
| strategy.angle, backup_angle, season_frame | a few words | > 80 | |
| strategy.rationale | 3-6 sentences | > 1000 | |

## Facts behind every line
- `fact_ids` holds the exact ids returned by list_facts (long ids, copied whole), from
  facts with canSupportCopy true and not superseded. The examples below shorten them
  to F03 only to fit the page; never write a shortened or invented id.
- Every digit you write in a benefit, step, use case, objection answer or FAQ answer
  must appear in the value or unit of a fact cited on that same line. "Sets up in 2
  minutes" needs a cited fact that says 2. Convert nothing: if the fact has inches
  only, write inches only.
- Headline and subheadline carry no fact ids but obey the same rule: nothing a cited
  benefit below them does not prove.
- A claim you wanted and could not support goes to dropped_claims with the reason; a
  fact you needed goes to facts_needed.

## Writing rules
- Grade 6-8 reading level. One idea per sentence. Second person.
- Short beats dense. No answer, benefit or step longer than 3 sentences; when an
  answer needs more, it is two questions.
- Each line answers a question the buyer asks (what is it, why use it, how do I use
  it, what size, what if I do not like it). A line that answers none of them goes.
- Trust needs a source. An award, certification, lab or safety test, or "tested by"
  line is written only when a FACT points to the supplier's document; otherwise it
  goes to dropped_claims. Reviews, stars and counts are never copy: the reviews app
  shows the real ones.
- Concrete beats abstract: numbers with units, materials, counts.
- Inches first, centimeters in parentheses; pounds then kilograms (when facts have both).
- Customer phrases from EvidencePack can shape wording; never present them as quotes.
- Beauty/wellness: appearance, cleansing, comfort, routine only.
- No urgency anywhere unless get_active_offers returns the exact phrase.

## Words the code blocks (check every field before returning)
The Auditor's code matches words, not meaning, in every text of the page. One hit in
the first six groups blocks the page for the owner; the rest send it back to you.
- **Health, any sense, any category**: treat ("treat yourself"), cure, heal, relief,
  relieve, pain, ache, sore, arthritis, injury, recovery, insomnia, sleepless nights,
  anxiety, depression, stress relief, inflammation, swelling, circulation, blood flow,
  regrow, hair loss, hair growth, collagen, anti-aging, wrinkle reduction, detox,
  therapy, therapeutic, therapist, medical-grade, clinical, clinically, doctor- or
  dermatologist-recommended, FDA approved/cleared, prevent(s) ("prevents spills"),
  prevention, diabetic, neuropathy, posture correction, weight loss, fat-burning,
  cellulite, spasm, cramp, muscle fatigue, muscle performance, muscle tension, tight
  muscles, knots in your back/neck, clinic, chiropractor, physio.
- **Urgency, price and offers** (allowed only as the exact phrase of an active offer):
  only N left, low stock, almost gone, selling fast, while supplies last, ends
  today/tonight/soon, today only, last chance, limited time, sale ends, countdown,
  hurry, don't miss out, act now, N people viewing, N sold in the last, trending,
  was $, compare at, % off, save $, sale price, now only $, discount, buy one get,
  BOGO, free gift, free shipping, free delivery, promo code, coupon.
- **Delivery**: any "ships/delivers/arrives in N days" other than the policy line;
  next-day, same-day, get it by, arrives by, fast or quick shipping, express, speedy;
  in time for / before / by Christmas or the holidays, last-minute gift, Christmas
  delivery, under the tree (unless the cutoff tool allows it today).
- **Platform**: spy, hidden camera, nanny cam, covert, surveillance; "are you
  overweight/depressed...", "do you suffer/struggle with", "your belly/weight/acne/
  wrinkles".
- **Other brands**: every name in compliance/ip-terms.md; dupe, as seen on, knock-off,
  look-alike, copycat, "inspired by the famous/popular...".
- **Reviews and testimonials**: stars, "4.8/5", "N reviews/customers/sold", verified
  buyer, testimonial, "customers love/say", first-person use ("I've used").
- **Guarantee and returns** (until the owner defines them): guarantee, warranty,
  money-back; "N-day returns", "returns within N days".
- **Hype and unproven quality**: miracle, magic, revolutionary, game-changer, #1,
  number one, best-selling, best in the world, top-rated, guaranteed results, viral,
  unbeatable, world-class, premium, luxury, professional-grade.
- **Safety and certification** (only with the document or spec in a cited fact):
  non-toxic, BPA-free, food-safe, FCC/UL/ETL/CE certified, waterproof, child-safe,
  fireproof.
Rewrite with what the product is and does: "keeps lids from sliding" instead of
"prevents spills"; "a small upgrade for your shelf" instead of "treat yourself".

## Ad copy blocks
- headlines_by_awareness: 3 per level (problem_aware, solution_aware, product_aware),
  ≤ 40 characters each (code rejects > 80 or more than 8), consistent with the page
  headline.
- primary_texts: short (≤ 125 characters, fits above "See more"; code rejects > 200),
  medium (2-3 lines; > 500 rejected), long (5-8 short lines: problem, mechanism,
  proof, offer if active, CTA; > 1200 rejected).
- Each primary text ends with one CTA and, if an offer is active, the offer line.
- Ad blocks obey every rule of the page: facts only, same blocked words.

## Example (Fridge Storage Rack, problem-aware; fact ids shortened here only)
- headline: "Stop digging through your fridge"
- subheadline: "A pull-out rack that turns one crowded shelf into two you can see."
- benefits: "See the back of the shelf — slides out on rails" [F05];
  "Made for the shelf you have — 12.6 x 4.3 x 3.1 in" [F03]
- shipping_line (supplier with a measured range): the tool's deliveryLine, for example
  "Ships in 1-3 business days; delivery in 9-18 business days."
- shipping_line (no measured range): "Shipping and delivery details are shown at checkout."
- primary_text short: "One crowded shelf, now two you can actually see. Slides out on rails."

## Output
CopyDoc.page and CopyDoc.ad_blocks as in the agent's output contract; every benefit,
step, use case, objection answer and FAQ answer carries fact_ids.

## Checklist
- [ ] Counts and lengths inside the table (3-6 benefits, 3-8 FAQ)
- [ ] Subheadline: 1 or 2 sentences, at most 35 words, says what it is and why it matters
- [ ] Every claim line has real fact ids; every digit is in a cited fact
- [ ] Headline = ad promise (message match)
- [ ] Shipping line is the tool's line or the no-range line; no other delivery wording
- [ ] No word from the blocked list in any field, ad blocks included
- [ ] No shipping or returns question in page.faq
- [ ] Dropped claims listed with reasons; missing facts in facts_needed
