# ADR-001 — Linguagem e runtime

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

TypeScript 5 estrito, Node.js 24 LTS.

## Por quê

Um só idioma do banco ao HUD; contratos compartilhados.

## Alternativas rejeitadas

Python no backend (duas linguagens, dois conjuntos de tipos).

## Como é imposta

`tsconfig.base.json` com `strict`; `engines.node >= 24` e `.nvmrc`; `pnpm typecheck` no CI (T-001).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
