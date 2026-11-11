---
name: ads-meta-preflight
description: Preflight gate the Ads Strategist runs before any Meta test plan or budget change - classifies account, pixel and conversion history as cold, mature or unknown, checks the economics and measurement gates, lists concurrent changes and who controls each delivery setting, and sets the verdict of the plan as firm, provisional or needs_input. Use after budget-envelope and before meta-test-structure on every plan.
---

# Meta preflight

Source: claude-ads@ac21644 - `skills/ads-meta/SKILL.md` (cold-start contract), `skills/ads-plan/SKILL.md`,
`skills/ads-plan/assets/ecommerce.md`, `skills/ads-budget/SKILL.md`, `ads/references/budget-allocation.md`,
`ads/references/automation-tier-classifier.md`, `ads/references/meta-ai-stack.md`. Adapted by ADR-038.
Read `claude-ads` first; its labels and gates are used here without repeating them.

## Why
A plan built on missing history, an unreconciled pixel or an invented ceiling looks like a plan and behaves like a guess.
This gate makes every gap visible before any money is allocated, and decides how firm the plan is allowed to be.

## Steps
1. Intake, from the task input and tools (never from memory): objective (Sales, accepted conversion = Shopify purchase),
   geography US, currency USD, store day `America/Denver`, planned start, today's phase in `calendar/2026-q4.yaml`, the
   products and their stage. A KIT_ONLY product never gets its own prospecting ad set.
2. Cold-start. Classify account, pixel and conversion history with the contract in `claude-ads`. In the app there is no
   tool that reads ad history: `get_account_constraints` shows that an account exists and its state, which proves neither
   `cold` nor `mature`, so the three dimensions are `unknown` unless the task input carries the evidence. In manual mode
   use the Meta Ads MCP read tools (first spend date, earlier campaigns, accepted Purchase events by week). Pixel event
   history is rarely in the campaign API: that is `unknown`, and you name the screen to bring (Events Manager overview
   and the Purchase event's last-received time).
3. Economics gate. Take break-even CPA and ROAS, target CPA and the caps from `get_margin_envelope` (the result of
   budget-envelope). In the app the engine only returns an envelope when the price, the cost and the owner's ceilings
   exist, so `ok: true` is the gate passing and `ok: false` is no plan at all (INV-011). In manual mode: unit cost
   missing, or an owner ceiling still `TODO(owner)` in limits.yaml, makes the verdict `needs_input` and no budget amount
   is proposed. Money in cents; never infer profit from platform ROAS.
4. Measurement gate. Read the Shopify-versus-Meta divergence for a lag-mature window, comparing like with like (the
   method is in ads-measurement-integrity; if you cannot run it, ask for its result, do not eyeball it). In the app you
   have no tool for it: `unknown`, unless the task input brings the result. Above
   `ads.tracking_divergence_max_pct`: propose no scaling, only a tracking check. Not computable (window too short,
   comparability item missing, no UTM coverage): `unknown`, so the plan is provisional with no scale step and no
   graduation.
5. Confounders. List every change in the last 14 days and every planned one in the test window: budget, creative,
   audience, offer, price, theme or page edits, policy status, tracking. Add the Nov 20 to Dec 1 freeze and any
   ad set still in learning. One decision surface per test.
6. Who controls what, one line per dimension (bidding, budget allocation, audience expansion, placements, creative
   variation, structure). Levels: T0 manual, T1 assisted (a person applies a draft), T2 bounded delegation (the platform
   acts inside limits someone set), T3 broad platform delegation (Advantage+ style), T4 an external agent writes.
   Today the owner applies your drafts in Ads Manager (T1). The future executor will apply them by itself (T4), so write
   every draft as if a machine will apply exactly what you wrote: ids, before and after, rollback. Flag two controllers
   on one dimension (for example platform budget allocation and an owner budget rule).
7. Verdict, one of: `firm` (every gate ok), `provisional` (at least one `unknown`: the paused draft can still be
   proposed, with no scale step and no graduation), `needs_input` (the owner must not approve this yet: the engine never
   turns a `needs_input` plan into a draft).

## Rules
- A `cold` or `unknown` dimension changes the plan, not only the wording: measurement validation first, small reversible
  tests, explicit hypotheses with confidence labels, no forecast, no scale step.
- Meta's published architecture and uplift numbers (Andromeda, GEM and the like) are `platform_stated` context. They are
  not a reason to restructure, to set a creative count or to promise a result.
- The house numbers in limits.yaml are `owner_policy`: write them into criteria as "owner rule", with the number from the
  file, never as "Meta needs".
- A draft that needs a ceiling you do not have is `needs_input`. A guessed ceiling is a financial risk (CLAUDE.md).

## Output (AdTestPlan, no new fields)
- `assumptions[0]`: `verdict: firm|provisional|needs_input - <one line why>`.
- Then one line per gate in `assumptions`: `[gate:cold_start account=<cold|mature|unknown> pixel=<...> conversion=<...>]`,
  `[gate:economics=<ok|blocked: field>]`, `[gate:measurement=<ok|over_limit|unknown>]`,
  `[gate:confounders=<none|list>]`, `[gate:control=<T1 owner applies; conflicts: ...>]`.
- `risks`: each material uncertainty with the cheapest way to settle it.
- `season_notes`, `ad_sets` and the rest as meta-test-structure and q4-pacing say. The contract refuses an empty text
  and a budget of 0: a `provisional` plan writes `graduation_rule` as "no graduation while provisional: <what is unknown>";
  a `needs_input` plan still carries the envelope's amounts (they are the engine's, not a promise) and says in
  `owner_note` what the owner must bring.

## Checklist
- [ ] Account, pixel and conversion classified separately, with the evidence read
- [ ] Economics gate from the envelope; missing ceilings stop the money
- [ ] Measurement gate compared like with like, or marked unknown
- [ ] Confounders and the freeze listed
- [ ] Control level recorded; draft written to be applied exactly as written
- [ ] Verdict on assumptions[0]; gate lines and risks filled
