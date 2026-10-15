# Meta audit controls (Homefy edition)

Loaded by: A8 · Owner: you · Review: quarterly, and whenever Meta changes Events Manager or Ads Manager
Source: claude-ads@ac21644, `ads/references/meta-audit.md`. The control ids are kept so a finding can be traced to the
upstream catalog; the text is Homefy's (ADR-038). Controls `H-01` to `H-10` are Homefy's own and come from our rules.

## How to use this file
- A control is judged from evidence you read, never from memory of how Meta "should" look. Evidence sources: `META`
  (Meta Ads MCP read tools: campaigns, ad sets, ads, insights, change history when exposed), `SHOP` (Shopify read
  tools), `OWNER` (a screen or export the owner brings: Events Manager, Ads Manager settings, Business settings),
  `LIMITS` (knowledge/ops/limits.yaml), `ENV` (the margin envelope), `PLAN` (the current AdTestPlan and creative briefs).
- Results: `pass`, `fail`, `unknown` (applicable but no evidence), `not_applicable` (the surface does not exist here).
- A control fails only on current account evidence measured against an owner number (`LIMITS`, `ENV`) or against a
  named, dated Meta source. No fixed platform-wide thresholds, benchmarks, dates or "Meta needs" rules from memory.
- "Default severity" is the impact if the control fails WITH observed impact, set here and not by you. Lower it with a
  stated reason when the impact is smaller; never raise it without observed impact. A missing server-side connection
  alone is an opportunity or a coverage gap, not a critical.
- Cold or unknown history (see `claude-ads`): mature-account controls are `unknown` or `not_applicable`, never `fail`.
- One root cause is one finding. Do not charge the same tracking failure again under its symptoms.

## 1. Measurement
| ID | Control | How Homefy judges it | Source | Default severity |
| --- | --- | --- | --- | --- |
| M01 | Meta Pixel installed | Pass: Events Manager shows Purchase received recently from the store domain. Fail: no Purchase received while Shopify has orders in the same window. | OWNER | critical |
| M02 | Conversions API applicability and status | Applies when the store's Meta sales channel or tag is meant to send server events. Pass: server Purchase events are received. Fail: expected and not received. Browser-only by the owner's choice: opportunity, not a failure. | OWNER | high |
| M03 | Event deduplication | Pass: browser and server Purchase share the event id and Events Manager shows them deduplicated. Fail: Events Manager reports duplicates, or Meta purchases clearly exceed Shopify orders from Meta-sourced sessions in a lag-mature window. | OWNER, SHOP, META | critical |
| M04 | Event Match Quality diagnostics | Compare the value the owner shows for Purchase with the account's own earlier reading. A drop is a finding; a value with no history is an observation. No fixed bar. | OWNER | medium |
| M05 | Domain verification | Pass: the store domain shows verified in Business settings. Fail: not verified while it limits events or ad settings. | OWNER | medium |
| M06 | Aggregated measurement applicability | Applies only if Events Manager shows event limits for the domain. Owner confirms none shown: not_applicable. | OWNER | info |
| M07 | Standard events vs custom | Pass: Purchase is the standard event, with `value` equal to the Shopify order total and `currency` USD. Fail: a custom name for Purchase, or value or currency missing or wrong. | OWNER, META | critical |
| M08 | CAPI Gateway | Applies only if the store uses it. Otherwise not_applicable. | OWNER | info |
| M09 | iOS attribution window | No pass or fail on the number. Record the account's attribution setting and keep it for the comparability gate. | OWNER, META | info |
| M10 | Data freshness | Pass: the Purchase event's last-received time is within the store's usual order rhythm. Fail: stale while Shopify has recent orders. | OWNER | high |
| M35 | Attribution setting | Record the setting on each active ad set. Fail only when ad sets that you are asked to compare use different settings and the plan ignores it. | META | medium |
| M39 | UTM parameters | Pass: ad URLs carry source, campaign and ad identifiers that Shopify keeps on the session or order (needed by ads-measurement-integrity). Fail: absent, so Shopify-side attribution to Meta cannot be done. | META, SHOP | high |
| M-AT1 | Attribution window post | No Homefy rule. Record the windows in force after any Meta change; compare only after normalising. | META | info |

## 2. Creative
| ID | Control | How Homefy judges it | Source | Default severity |
| --- | --- | --- | --- | --- |
| M25 | Creative format diversity | Pass: the active ads cover the formats the creative briefs planned. A resize of one asset is coverage, not diversity. | META, PLAN | medium |
| M26 | Creative concept coverage | Pass: the live concepts match the sprint plan, each concept different from the others in at least two of angle, format, persona, setting, proof. | META, PLAN | medium |
| M27 | Video aspect ratios | Pass: each active video has the placement versions its brief called for, verified as ads-creative-specs says. | META, PLAN | medium |
| M28 | Creative fatigue detection | Use the states and thresholds of fatigue-diagnosis (`fatigue.*` in LIMITS) against each ad's own baseline. Fail: an ad in a fatigue state with no refresh request queued. Unknown: under the minimum impressions or in learning. | META, LIMITS | high |
| M29 | Hook rate | Observation: 3-second plays over impressions, against the ad's own baseline. No outside bar. | META | info |
| M30 | Social proof utilization | Pass: ads use real proof (live demo, on-screen measurement, verified reviews under the brand rules). Never judged by the presence of a review quote alone. | META, PLAN | medium |
| M31 | UGC / social-native content | Informational: share of concepts using the UGC production modes. | META, PLAN | info |
| M32 | Advantage+ Creative | Adopting it is an opportunity, never a failure. Record which enhancements are on. Fail: an enhancement that alters realistic people, voices or scenes is on while the ai-ugc-disclosure label rule is not met. | META | high |
| M-CR1 | Creative freshness | Age alone is not fatigue. Judge only through M28. | META | info |
| M-CR2 | Frequency: Prospecting | Fail only when 7-day frequency in cold prospecting is above `fatigue.cold_frequency_7d_max` AND CTR is falling against the ad's own baseline. | META, LIMITS | medium |
| M-CR3 | Frequency: Retargeting | Same test with `fatigue.warm_frequency_7d_max`. | META, LIMITS | medium |
| M-CR4 | CTR benchmark | Not a Homefy control. CTR is judged against the ad's own baseline in M28. not_applicable. | - | - |

## 3. Structure and budget
| ID | Control | How Homefy judges it | Source | Default severity |
| --- | --- | --- | --- | --- |
| M11 | Campaign fragmentation | Pass: structure follows meta-test-structure (one testing and one scaling campaign per month). Fail: leftover campaigns splitting budget with no purpose in the plan. | META, PLAN | medium |
| M12 | Campaign- vs ad-set-budget control | Pass: testing runs ABO with a budget per concept; scaling runs CBO or Advantage+ as planned. | META, PLAN | medium |
| M13 | Learning phase status | Observation: which ad sets are in learning or limited. No judgement of an ad set in learning. | META | info |
| M14 | Learning phase resets | Fail: edits to live ad sets or ads that reset learning without a logged reason, or any structural edit or live-ad edit from Nov 20 to Dec 1. | META, OWNER | high |
| M15 | Advantage+ Sales campaign | Opportunity only. The scaling campaign may use it as the plan says. | META, PLAN | info |
| M16 | Ad set consolidation | Mature accounts only. Fail only with evidence that fragmentation keeps ad sets from leaving learning. No "fewer is better" rule. | META | medium |
| M17 | Budget distribution | Fail: spend keeps flowing to ad sets the plan marked for pause, or well away from the plan with no reason logged. | META, PLAN | high |
| M18 | Campaign objective alignment | Pass: Sales objective with Purchase optimization. Fail: a Traffic or Engagement objective used to buy sales. | META | critical |
| M36 | Bid strategy appropriateness | Record it. Judge only against the envelope's target CPA and the delivery evidence. No universal bid rule. | META, ENV | medium |
| M40 | A/B testing active | Informational: are tests designed as ads-experiment-design says? Opportunity. | PLAN | info |
| M-ST1 | Budget adequacy | Fail: an ad set below `ads.min_daily_budget_per_adset_cents`, a concept above `ads.max_test_budget_per_concept_cents`, or the account above `ads.daily_account_cap_cents`. | META, LIMITS, ENV | high |
| M-ST2 | Budget utilization | Observation: spend against budget over the window. Under-delivery is a diagnosis question (budget, audience, policy, creative, learning), not a verdict. | META | medium |

## 4. Audiences and delivery
| ID | Control | How Homefy judges it | Source | Default severity |
| --- | --- | --- | --- | --- |
| M19 | Audience overlap | Overlap between broad ad sets is expected. Fail only when retargeting and prospecting ad sets reach the same people with no exclusion. | META | medium |
| M20 | Custom Audience freshness | not_applicable when there are no custom audiences. | META | medium |
| M21 | Lookalike source quality | not_applicable unless lookalikes are used. | META | medium |
| M22 | Advantage+ Audience testing | Opportunity only. | META | info |
| M23 | Exclusion audiences | Pass: recent purchasers (last 30 days) are excluded from prospecting where the setup allows, as meta-test-structure says. | META | medium |
| M24 | First-party data utilization | Opportunity. Customer lists carry consent and minimisation duties; never recommend an upload without the owner's decision. | OWNER | high |
| M33 | Advantage+ Placements | Pass: automatic placements, unless a creative exists only in 9:16. Opportunity otherwise. | META | info |
| M34 | Placement performance review | Compare placements only with enough volume. A placement change is a draft with evidence, never a rule. | META | medium |
| M37 | Frequency cap monitoring | Observation. | META | info |
| M38 | Breakdown reporting | Informational: are breakdowns read before a placement or audience decision? | META | info |

## 5. Homefy controls (from our own rules, not from claude-ads)
| ID | Control | How Homefy judges it | Basis | Source | Default severity |
| --- | --- | --- | --- | --- | --- |
| H-01 | Born paused | Pass: every ad object was created PAUSED and went live only through an approved activation. | INV-006 | META | critical |
| H-02 | Approved creative only | Pass: every active ad maps to a creative with an Auditor PASS. | operating playbook rule 3 | META, PLAN | critical |
| H-03 | AI label | Pass: every ad with realistic AI-generated people, voices or scenes carries the label. | ai-ugc-disclosure | META | critical |
| H-04 | Offer truth | Fail: an active ad states an offer or urgency that `offers/active.yaml` does not allow now. | INV-019 | META, PLAN | high |
| H-05 | Spend within the caps | Pass: spend stays within the account cap and the per-concept envelope. | LIMITS | META, LIMITS | critical |
| H-06 | Freeze respected | Pass: from Nov 20 to Dec 1 only pauses and budget changes within policy. | calendar 2026-q4 | META | high |
| H-07 | Account spend limit set | Pass: the owner shows an account spending limit in Ads Manager. Fail: none (IMPLEMENTATION requires it before the ads milestone). | IMPLEMENTATION §17 | OWNER | high |
| H-08 | No sensitive targeting | Fail: any ad set targets or excludes by health, religion, politics, sexual orientation or financial status. | agent rules | META | critical |
| H-09 | Destination match | Pass: the ad's landing page is the product advertised, with the same offer and price. | meta-ad-policies | META, SHOP | high |
| H-10 | Disapprovals and restrictions | Observation first: disapproved or limited ads, open appeals, account quality notices. Fail: an active restriction with no response in progress. | meta-ad-policies | META, OWNER | high |

## 6. Unscored watchlist (never a failure)
These upstream controls track product awareness and governance. Check eligibility, record an opportunity or nothing, and
never subtract anything: M-AN1 creative diversity in the ranking system, M-IA1 and M64 incremental attribution, M-TH1
Threads placement, M51 to M53 Meta Ads MCP inventory, paused-by-default and write governance (ours are the read-only
connector, the hooks, INV-006 and the executor), M54 to M59 metric definitions, default windows and view-through,
M60 to M63 provenance of claims about GEM, Lattice, Andromeda and ARM (state hidden behaviour as `unknown`, never as
fact), M65 ad-level placement control, M66 AI-generated Instant Forms, M67 and M68 audience-retention and detailed-info
governance (privacy), M69 Advantage+ creative image generation categories (AI label), M70 to M72 automotive, digital
services tax and one-click CAPI setup.
