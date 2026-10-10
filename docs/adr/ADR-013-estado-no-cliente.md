# ADR-013 — Estado no cliente

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

TanStack Query 5 para dados do servidor, Zustand para estado de UI.

## Por quê

Cache e invalidação por evento.

## Alternativas rejeitadas

Redux.

## Como é imposta

`apps/jarvis/lib` (T-008): o SSE só invalida consultas, nunca é fonte de estado.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
