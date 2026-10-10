# ADR-010 — Shopify

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

GraphQL Admin API versão `2026-10`, cliente `@shopify/admin-api-client`.

## Por quê

Versão estável mais recente, suportada até 16/10/2027.

## Alternativas rejeitadas

REST Admin (legado).

## Como é imposta

`SHOPIFY_API_VERSION` fixada; queries validadas contra o schema introspectado no CI (INV-007, T-101).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
