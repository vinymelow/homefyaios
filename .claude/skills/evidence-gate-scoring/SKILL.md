---
name: evidence-gate-scoring
description: Score a validated candidate from 1 to 5 on five evidence gates (demand, market gap, supplier, compliance, creative proof), point each score to the evidence rows that back it and report the unit-economics and saturation inputs. The agent reports gates and facts; the code computes the score, the knockouts, the saturation test, the economics and the PROCEED, INVESTIGATE or STOP decision. Use after wh-candidate-validation for every candidate.
---

# Evidence gate scoring

## You report, the code decides
You report three things per candidate:
1. the five gates, each from 1 to 5, with the ids of the evidence rows that back it;
2. the economics inputs (prices and costs in integer cents, and the cost status);
3. the saturation inputs (the leader's active ads and trend) and which gap hypotheses
   survive.

The code then computes everything that follows, from `knowledge/ops/research.yaml`:
score, knockouts, saturation, margin, maximum CPA and decision. You still fill `score`,
`decision` and `knockouts` with your own arithmetic, but they are kept only to measure
divergence. When they disagree with the code, the code wins. Never tell the owner a
product is approved.

## Gate rubrics

| Gate | 1 | 3 | 5 |
| --- | --- | --- | --- |
| demand | 1 advertiser, or ads stopped 30 or more days ago | 3 to 9 active advertisers, an ad running 14 or more days | 10 or more advertisers, ads running 30 or more days, the active count rising, 2 or more brands with a revenue band |
| market_gap | everyone says the same thing to the same audience and the leader dominates | 2 or 3 angles, some audience underserved | generic "for everyone" angles, repeated objections nobody answers, no store speaks to a specific person |
| supplier | no supplier that ships to the US, or delivery of 20 or more days | a supplier with 8 to 15 day US delivery, no sample yet | 5 to 10 day US delivery, a sample is possible, the cost closes the economics |
| compliance | a health or medical claim is needed to sell it, a third-party trademark, an item Meta prohibits | claims that need careful wording | no sensitive claim, no third-party mark, no safety risk |
| creative_proof | the result cannot be shown on video | a demo shows the result with some effort | the result is visible in 3 seconds, an honest before and after, a clear everyday scene |

Use 2 and 4 when the facts sit between columns. Compliance follows
`knowledge/compliance/meta-ad-policies.md` and `knowledge/compliance/ip-terms.md`.

Score only from facts in the evidence log, and list their ids in the gate's
`evidence_ids`. A gate with no logged fact of its own counts as 1, whatever you wrote.

Supplier is pending until the owner brings a quote: score it 3 if a supplier with US
delivery is known to exist, else 2, and set `cost_status` to "estimated". Log that as
a `supplier` row with confidence `pending` (source: the page where you looked) and
point the gate to it; without the row the gate counts as 1.

In the app, revenue bands and the growth of the active count cannot be observed (see
wh-candidate-validation). The demand column 5 needs both, so there demand is at most 4,
and only with the advertiser and days-running facts logged. Do not round a gate up
because a number is missing: missing evidence means the lower score.

## What the code does with your report (for your information)
- Score = (demand + market_gap + supplier + compliance + creative_proof) x 4.
- Knockouts, any one stops the candidate whatever the score: compliance = 1; demand = 1;
  the competitor price outside the band with no named bundle bringing it inside; the
  maximum CPA below the floor.
- Saturation: the leader has more active ads than the threshold AND its active count is
  declining AND none of your three gap hypotheses survives. Then the market gap counts
  as 1 and the candidate stops.
- Unit economics, in integer cents: margin = price - (product cost + shipping + price x
  payment fee + price x returns reserve); maximum CPA = the configured ratio x margin,
  rounded down. The price is the competitor price, or the named bundle's price when the
  competitor price is outside the band.
- Decision: PROCEED needs the minimum score, no knockout, supplier 3 or more and a
  quoted cost. INVESTIGATE is the same score with something pending: supplier or sample,
  an estimated cost, an unknown price or cost. Everything else is STOP.
- The stop rule for the ad test (spend a multiple of the maximum CPA with no purchase) is
  a proposal the code derives; the Ads Strategist and the policy decide the test.

## Economics inputs you report
| field | meaning |
| --- | --- |
| `competitor_price_cents` | the dominant competitor selling price; null when not observed |
| `bundle` | only when a realistic bundle brings the price inside the band: its name and its price in cents; otherwise null |
| `product_cost_cents`, `shipping_cents` | the cost of what is sold (the bundle when there is one); null when unknown |
| `cost_status` | "quoted" only with a supplier quote the owner brought; otherwise "estimated" |

Never round toward the business. Never turn an unknown into a number.

## Worked examples
- A shaping tool: strong gates, but the leader has well over the threshold of active
  ads, is declining, and no gap hypothesis survives. You report those three facts; the
  code applies the saturation test and stops it.
- A satin curler set: viral, but competitors sell at about 1200 cents. You report the
  price; the code stops it on economics, unless you can name a real bundle whose price
  is inside the band.
- A pet hair glove kit: 2 brands with revenue, 180 or more active ads, every ad generic.
  Demand 5, market gap 4, compliance 5, creative proof 5, supplier pending (3). The code
  computes 88 and INVESTIGATE until the owner brings the quote and the sample passes.
- Worked numbers: price 6900; product plus shipping 2448; payment 3% = 207; returns 5% =
  345; margin 3900; maximum CPA 1950, above a 1500 floor.

## Checklist
- [ ] every gate score lists evidence ids of that same gate
- [ ] no gate scored above 1 without a logged fact
- [ ] economics inputs in integer cents; unknown is null; cost_status set honestly
- [ ] the leader's active ads and trend reported, or null and "unknown"
- [ ] each gap hypothesis marked as surviving or not
- [ ] no approval language anywhere: the decision belongs to the code
