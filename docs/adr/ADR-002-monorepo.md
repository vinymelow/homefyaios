# ADR-002 — Monorepo

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

pnpm workspaces + Turborepo.

## Por quê

Cache de build e tarefas por pacote.

## Alternativas rejeitadas

Nx (mais pesado para um operador só).

## Como é imposta

`pnpm-workspace.yaml`, `turbo.json`, `packageManager` fixado; CI usa `--frozen-lockfile` (T-001).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
