# ADR-006 — Workflows

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Motor próprio de máquina de estados sobre tabelas + pg-boss.

## Por quê

Poucos fluxos, regras específicas, tudo auditável em SQL.

## Alternativas rejeitadas

Temporal (reavaliar acima de ~10 fluxos simultâneos).

## Como é imposta

`apps/alfred/src/orchestrator/` (M2, T-201 e T-202).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
