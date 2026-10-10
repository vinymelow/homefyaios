# ADR-021 — Deploy e saúde

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Docker Compose num VPS, Caddy na borda, imagens no GHCR via GitHub Actions; healthchecks.io externo.

## Por quê

Simples e reprodutível; alerta mesmo com o VPS fora do ar.

## Alternativas rejeitadas

Kubernetes.

## Como é imposta

`infra/` e `.github/workflows/` (T-009); sinal de vida no `alfred-scheduler`.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
