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
| CREATIVE_FATIGUE (CTR) | CTR −20-30% with CPM stable | Hook refresh if hook rate fell, else new concept |
| AUDIENCE_FATIGUE | CTR falling with CPM rising, and 7-day frequency > 2.5 in cold prospecting | New persona/setting concept; broaden; don't just swap hooks |
| AUCTION_PRESSURE | CPM up, CTR and hook rate stable, frequency normal (e.g. BFCM week) | No creative change; review budget vs envelope with peak multiplier |

## Rules
- Seasonal days distort baselines; on BFCM days compare with the same days' plan
  (peak multiplier), not October.
- A state needs ≥ 3 days of the pattern, except a crash (> 40% drop) confirmed over 2.
- During the freeze (Nov 20-Dec 1) actions are only pauses/budget; creative refresh
  requests are queued for Dec 2 unless pre-built seasonal ads exist.
- Report the evidence numbers for every state.

## Output (InsightReport.creative_findings)
```json
{"ad_or_concept": "FSR_C01_h2_v1", "state": "HOOK_FATIGUE",
 "evidence": {"hook_rate": [0.31, 0.23], "hold_rate": [0.42, 0.40], "ctr": [1.6, 1.3],
              "cpm": [14.2, 14.6], "freq_7d": 1.9, "cpa": [12.1, 16.8], "window": "Oct 20-23 vs baseline"},
 "action": "Hook refresh request to A6: keep body, 3 new hook types (not persona call-out)"}
```

## Checklist
- [ ] Baseline is the ad's own, not seasonal
- [ ] Sample sizes checked
- [ ] State follows the table with evidence numbers
- [ ] Action routed (A6 hooks/concept, A7 budget)
- [ ] Freeze respected
