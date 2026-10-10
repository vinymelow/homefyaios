# ADR-009 — Contratos

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

zod 4, com `z.toJSONSchema()` para gerar o schema de saída dos agentes.

## Por quê

Uma fonte de verdade para validação e para o LLM.

## Alternativas rejeitadas

Schemas JSON escritos à mão.

## Como é imposta

`packages/contracts`; um teste de contrato por tipo de evento (INV-005, M0).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
