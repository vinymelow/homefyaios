# ADR-008 — Modelos

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

Aliases `haiku`, `sonnet`, `opus` por agente, configuráveis por variável de ambiente, com `fallbackModel`.

## Por quê

Trocar modelo sem mudar código.

## Alternativas rejeitadas

Modelo fixo no código.

## Como é imposta

`AGENT_MODEL_A0…A9` (M2). Nenhum identificador de modelo fixo no código da app.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
