# ADR-004 — Banco

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

PostgreSQL 17 + pgvector, ORM Drizzle com migrações SQL versionadas.

## Por quê

Um único banco para dados, fila e vetores.

## Alternativas rejeitadas

MongoDB; banco vetorial separado.

## Como é imposta

`packages/db` (T-003); testes na imagem `pgvector/pgvector:pg17` (ADR-026); migrações conforme a ADR-027.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
