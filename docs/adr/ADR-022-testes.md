# ADR-022 — Testes

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Vitest, Testcontainers (Postgres real), MSW para HTTP, Playwright para o Jarvis.

## Por quê

Testes contra Postgres real, sem mocks de banco.

## Alternativas rejeitadas

Jest; banco em memória.

## Como é imposta

Ver ADR-026. Nenhum teste de banco usa mock (INV-012).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
