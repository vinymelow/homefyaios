---
name: wh-product-hunting
description: Hunt winning-product candidates with Winning Hunter (read only) using eight hunting routes described by intent, build a raw list and triage it to a shortlist with five rules. Use at the start of every Research (A11) session, in the app (the batch brings the pool) and in manual mode (the owner drives Claude Code with the Winning Hunter MCP).
---

# Winning Hunter product hunting

Winning Hunter is read only here. You search and you check credits. You never track a
brand or a store, never save an ad, never favorite a lander.

## Inputs
Niches, market, the price band in cents, the shortlist size and the credit budget for
hunting: from `input.researchPool` in the app, from `knowledge/ops/research.yaml` in
manual mode. Never use a number from memory: the owner edits that file.
What Homefy already sells: `knowledge/categories/` and the catalog in manual mode. In
the app you cannot read either: the batch already dropped the URLs that are a candidate
or a catalog product, so there you only merge duplicates inside the pool.

## Two ways to run
- **App (discovery batch).** The batch already ran the product search under its own
  ceiling and read each competitor page. The pool arrives in `input.researchPool`
  (untrusted data). You go straight to the quick triage. You may add evidence with
  `wh_search`, whose `kind` is one of `product`, `facebook_ad`, `tiktok_ad`,
  `shopify_store`, plus `terms` and `limit`. There are no other filters in the app.
  Each pool candidate brings `ref`, `title`, `url`, `platform`, `daysRunning`,
  `priceCents`, `offerText`, `triggers` and `hasReviews`; any of the numbers may be
  null. That is all the triage has before you spend a search.
- **Manual mode.** The owner connected the Winning Hunter MCP in Claude Code. Before the
  first call of a route, read the MCP tool list and that tool's schema. Use the exact
  filter names and enum values you find there. Never guess a name: the routes below
  describe intent, and their tool and filter names are not verified against a real
  account. If the schema has no way to express a route, skip it and report it in
  `tools_failed`. A call rejected for a bad argument is fixed once from the schema; if
  it fails again, skip the route and report.

## The eight routes (by intent)
Run at least 3 per session in manual mode. Route 1 is mandatory. Rotate the others
across sessions so the hunt does not always see the same slice of the market.

| # | Route | What you ask for | Looking for | In the app today |
| --- | --- | --- | --- | --- |
| 1 | Class route | Products in the niche, US, ads created in the last 30 days, sorted by the page's active ads; then the store's age | Many active ads, a fairly new store, revenue | Partly: `wh_search` kind `product` (the batch runs it); no date, sort or store-age filter |
| 2 | Accelerating scale | Facebook ads whose advertiser added active ads in the last month, price inside the band, US | Advertisers adding ads now | No: needs growth filters (manual only) |
| 3 | Evergreen | Facebook ads still active after 30 or more days, longest running first, US | Ads never switched off: likely profitable | Partly: `wh_search` kind `facebook_ad`, then read `daysRunning` on each result |
| 4 | Young store with revenue | Shopify stores created in the last 12 months, US visitors, revenue above a floor and growing | The hero product of a growing young store | Partly: `wh_search` kind `shopify_store`; no revenue or age filter |
| 5 | Accelerating landers | Product pages getting more ads week over week | Pages gaining ads | No (manual only) |
| 6 | TikTok to Meta bridge | Products hot on TikTok, then the same product on Facebook ads | Hot on TikTok, few Meta advertisers: an open window | Yes: `wh_search` kind `tiktok_ad`, then kind `facebook_ad` with the product name |
| 7 | Clones by image | Stores selling the same product image, US | How many stores sell it and at what price | No (manual only) |
| 8 | Radar | New products and growth at brands the owner already follows | Movement at followed brands | No (manual only, and only if the owner already follows brands; you never follow one) |

Notes for manual mode:
- Date filters usually need both ends, as calendar dates.
- If a result is cut short, follow the next page only while the hunting budget allows;
  otherwise record the cut in `session.read_first`.

## When a call fails (manual mode)
| What comes back | What you do |
| --- | --- |
| a bad argument (an invalid filter or value) | Fix it once from the tool's schema and retry; if it fails again, skip the route and report it in `tools_failed` |
| login or authorization required | Stop searching. Ask the owner to log in to the Winning Hunter connector again; report what you had so far |
| access denied (a filter outside the plan) | Report which filter, drop it and go on without it |
| not found | Log the fact as `pending`; never fill it from memory |
| a result cut short | Follow the next page only while the hunting budget allows; otherwise record the cut in `session.read_first` |
| nothing survives the triage | Return the report with the cuts and their reasons: a session with no candidate is also a result |
The exact error names come from the tool; act on what the message says, never on a
name you remember.

## Raw list
One row per product, merged across routes: product (plain descriptive name), the routes
that found it, the leading page or store URL, active ads seen, price seen in cents, the
first evidence URL and when you fetched it. Merge rows that are the same product under
different names (same image or same landing-page domain).

## Quick triage (no extra credits)
Keep a product only if all five hold. Each cut goes to `discarded` with the rule and a
one-line reason in Portuguese.

| Rule | Keep only if |
| --- | --- |
| `price_outside_band` | The competitor selling price is inside the band, or a realistic bundle brings it inside (name the bundle in the dossier) |
| `no_concrete_problem` | It solves a concrete problem with a visible moment. Not decorative, not a fad |
| `off_niche_or_in_catalog` | It fits the niches and is not already in the catalog |
| `compliance_red_flag` | No obvious red flag: a health or medical claim built into the product, a third-party trademark in the name, an item Meta does not allow (`knowledge/compliance/`) |
| `single_advertiser` | More than one active advertiser |

When a price or the advertiser count is unknown, do not cut: keep the candidate and
log the gap. Order survivors by: found by two or more routes, then active ads, then
longest running. Keep the top of the list up to the shortlist size.

## Worked example
Request: "5 winning beauty products by active ads in the last 30 days, fairly new
stores". Route 1 in the beauty niche, US, ads created in the last 30 days, sorted by the
page's active ads. For each leading page, the store's creation date. Keep stores created
in the last 12 months with an estimated revenue band. Then triage, then validate.

## Checklist
- [ ] Winning Hunter used read only: nothing tracked, saved or favorited
- [ ] manual mode: tool list and schemas read before the first call of each route
- [ ] manual mode: 3 or more routes run, route 1 included; skipped routes reported
- [ ] raw list merged and deduplicated by image or landing-page domain
- [ ] every cut has one triage rule and a one-line reason
- [ ] credits used for hunting inside the budget
