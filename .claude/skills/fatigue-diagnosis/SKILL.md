---
name: fatigue-diagnosis
description: Classify each live Homefy ad or concept as HEALTHY, HOOK_FATIGUE, CONCEPT_FATIGUE, AUDIENCE_FATIGUE, AUCTION_PRESSURE, LEARNING or NOT_ENOUGH_DATA from hook rate, hold rate, CTR, CPM, frequency and CPA against its own baseline, and route the fix (new hooks, new concept, new persona/setting, budget). Use weekly on all live ads and whenever CPA rises or CTR falls.
---

# Fatigue diagnosis

## The order fatigue shows up (summarized: Motion, Segwise, Superads, Niblin)
Hook rate falls first; then CTR; then CPM rises; only then CPA and ROAS worsen — by
which time money has been lost for days. So watch the early signals.

## Definitions
- Hook rate = 3-second video plays ÷ impressions.
- Hold rate = ThruPlays (or 15-second plays) ÷ 3-second plays.
- Baseline = the ad's own average over its first 7 delivered days after learning
  (or its best stable 7 days).
Thresholds live in knowledge/frameworks/fatigue-signals.md; defaults below.

## Classification
| State | Rule (vs own baseline, last 3-7 days) | Action |
| --- | --- | --- |
| LEARNING | < 7 days live or < 50 conversions-equivalent in the ad set's learning | Wait; no edits |
| NOT_ENOUGH_DATA | < 2,000 impressions in the window | Wait or consolidate |
| HEALTHY | All within 15% of baseline; CPA ≤ target | None |
| HOOK_FATIGUE | Hook rate −20% or more, hold rate stable (±10%) | A6 hook refresh (3 new hooks, same body) |
| CONCEPT_FATIGUE | Hold rate −20% or more (with or without hook drop) | A6 new concept (different angle) |
| CTR decay (no state of its own) | CTR −20-30% with CPM stable | Report it as HOOK_FATIGUE if hook rate fell, else CONCEPT_FATIGUE; say in `action` that CTR was the signal |
| AUDIENCE_FATIGUE | CTR falling with CPM rising, and 7-day frequency > 2.5 in cold prospecting | New persona/setting concept; broaden; don't just swap hooks |
| AUCTION_PRESSURE | CPM up, CTR and hook rate stable, frequency normal (e.g. BFCM week) | No creative change; review budget vs envelope with peak multiplier |

## Rules
- No ad metrics in your data (the weekly retro in the app has none): classify nothing,
  leave `creative_findings` empty and name the gap in `data_gaps`. NOT_ENOUGH_DATA is
  for an ad you could read with too few impressions, not for an ad you could not read.
- The numbers in the table are the defaults; `fatigue` in knowledge/ops/limits.yaml wins
  where it has the number.
- Seasonal days distort baselines; on BFCM days compare with the same days' plan
  (peak multiplier), not October.
- A state needs ≥ 3 days of the pattern, except a crash (> 40% drop) confirmed over 2.
- During the freeze (Nov 20-Dec 1) actions are only pauses/budget; creative refresh
  requests are queued for Dec 2 unless pre-built seasonal ads exist.
- Report the evidence numbers for every state.

## Output (InsightReport.creative_findings)
`state` is one of the seven contract values. `evidence` is a flat map (text, number,
true/false or null per key; never a list): one key for the baseline and one for now.
Illustrative:
```json
{"ad_or_concept": "FSR_c1_h2_v1", "state": "HOOK_FATIGUE",
 "evidence": {"hook_rate_baseline": 0.31, "hook_rate_now": 0.23, "hold_rate_baseline": 0.42,
              "hold_rate_now": 0.40, "ctr_baseline_pct": 1.6, "ctr_now_pct": 1.3,
              "freq_7d": 1.9, "impressions_window": 6400, "window": "Oct 20-23 vs first 7 days"},
 "action": "Pedir ao A6 troca de ganchos: mesmo corpo, 3 ganchos de tipos novos"}
```

## Checklist
- [ ] Baseline is the ad's own, not seasonal
- [ ] Sample sizes checked
- [ ] State is one of the seven contract values, with flat evidence numbers
- [ ] No ad data: no finding, gap named
- [ ] Action routed (A6 hooks/concept, A7 budget)
- [ ] Freeze respected
