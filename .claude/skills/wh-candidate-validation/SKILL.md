---
name: wh-candidate-validation
description: Validate one shortlisted product with Winning Hunter (read only) in seven steps - advertiser map, brand grouping, store revenue and age, top ads, lead-ad anatomy, second demand source, price and saturation - and write the evidence log that backs every gate. Use for every shortlisted candidate in a Research (A11) session.
---

# Candidate validation

## Goal
A candidate is proven only when at least 2 independent brands show revenue on it and
their ads are still active.

## Budget
At most the per-candidate credit budget (`input.researchPool.credits` in the app,
`knowledge/ops/research.yaml` in manual mode). Stop early when a fact makes a gate 1 on
compliance or demand: log it and move on. The code turns that into a STOP.

## What the app can measure
`wh_search` returns, per result, only `id`, `kind`, `title`, `url`, `platform`,
`firstSeen` and `daysRunning`. `fetch_page` returns the structure of one page. So in the
app:
- ads and brands are counted from the results you got. The list is cut at the limit, so
  the count is "at least N", logged as `measured` with that wording;
- brands are grouped by the domain of a store or landing-page URL. A result whose URL is
  on the ad platform or on Winning Hunter does not name a brand: leave it out of
  `demand.brands`;
- revenue band, store creation date, spend, reach, rank, the leader's total of active
  ads and any trend are NOT available: null, trend "unknown", and one open question;
- the price is the one `fetch_page` shows on the competitor page (or the pool's
  `priceCents`). Convert to integer cents; two different prices on the page means the
  price is not observed.
A search that returns `ok: false` or zero results is logged in `session.tools_failed`
(or as a `pending` row); it is never evidence that demand is absent.

## The seven steps (by intent)
What you can do depends on the mode. In the app you have `wh_search` (kinds `product`,
`facebook_ad`, `tiktok_ad`, `shopify_store`) and `fetch_page`. In manual mode read the
Winning Hunter MCP tool list first and use only read tools; never guess a tool or a
filter name. A step you cannot run is not skipped silently: its fact stays `pending`
and goes to `open_questions`.

1. **Advertiser map.** Search Facebook ads by the product name. Record how many ads
   and pages you see and the pages with most ads. App: `wh_search` kind `facebook_ad`.
2. **Group pages into brands.** The same creative across pages is usually one brand
   buying reach. Group by the landing-page domain, never by the page name. Count brands.
3. **Store revenue and age per brand.** For the 2 or 3 largest brands: the revenue
   band, the creation date and the trend. A brand that scaled and then shrank means a
   proven market and possibly exhausted angles: record that as a hypothesis, never as a
   fact. Manual only; read-only store details. Never follow a brand to get them.
4. **Top ads per brand.** Keep up to 3 per brand: spend, reach, days running, rank.
   App: only `daysRunning` is available; the rest is null.
5. **Lead-ad anatomy.** For the top ad: hook type, angle, landing page, days running.
   Describe the structure; never copy the text. App: `fetch_page` on the landing page.
6. **Second demand source.** One proof outside Meta: TikTok product results, a
   12-month topic trend, or ad growth on the lander. App: `wh_search` kind `tiktok_ad`.
   Proof outside Meta lowers the risk of a one-advertiser spike.
7. **Price and saturation.** How many stores sell it and the price range, in cents. A
   dominant price below the band is an economics problem: report the price as it is.
   App: `wh_search` kind `shopify_store` and the price `fetch_page` shows.

## Evidence log
One row per fact. A row without a source URL does not exist.

| field | meaning |
| --- | --- |
| `id` | `E1`, `E2`... unique inside the dossier |
| `gate` | `demand`, `market_gap`, `supplier`, `compliance` or `creative_proof` |
| `fact` | one sentence with the number, in your own words: "Page X: 312 active ads, up 18% in a month" |
| `source_tool` | the tool that returned it |
| `source_url` | the ad, store or page URL (http or https) |
| `fetched_at` | ISO 8601 timestamp with offset |
| `confidence` | `measured` (a number the tool returned), `estimated` (a band or your estimate), `pending` (not known yet) |

Money in every field is integer US cents.

## What this skill does not do
- Customer language: if the source does not return reviews or comments, leave
  `problem.customer_words` empty and add the open question "Palavras do cliente: A2
  (review-mining)".
- Supplier cost: Winning Hunter has none. Leave `product_cost_cents` null, or give an
  estimate with `cost_status` "estimated", and add the open question "Cotação do
  fornecedor: dono".

## Worked example (pet hair glove)
1. About 180 active ads across advertisers; one clear leader.
2. The same creative across many pages, one landing-page domain: one brand.
3. Leader: estimated revenue band 30,000 to 59,000 USD a month (3000000 to 5900000
   cents), a fairly new store. A second brand with a larger band that later scaled down.
4. The leader's top ad by reach and spend, top 1% rank.
5. Lead ad: compares other pet-hair removers, then shows the product.
Reported: 2 independent brands with revenue, so the demand facts are strong. Every ad
speaks to all pet owners, so a market gap is likely (go to angle-gap-mapping).

## Checklist
- [ ] brands counted by landing-page domain, not pages
- [ ] 2 or more brands with a revenue band recorded, or the demand gate says why not
- [ ] up to 3 top ads recorded per brand, unknown fields null
- [ ] a second demand source outside Meta, or an open question for it
- [ ] the price range from stores that sell it, in cents
- [ ] every fact has source_tool, source_url, fetched_at and confidence
- [ ] credits inside the per-candidate budget; nothing tracked, saved or favorited
