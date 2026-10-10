# ADR-012 — Frontend

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Next.js 16 (App Router), React 19, Tailwind 4, shadcn/ui.

## Por quê

Ecossistema maduro, PWA simples.

## Alternativas rejeitadas

Vite SPA puro (perde rotas de servidor para auth).

## Como é imposta

`apps/jarvis` (T-008).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
