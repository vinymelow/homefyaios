# ADR-011 — Clientes MCP

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

`@modelcontextprotocol/sdk` com transporte HTTP streamable, chamado por executores determinísticos.

## Por quê

MCP usado como API: nenhum LLM no caminho de escrita.

## Alternativas rejeitadas

Deixar o LLM chamar o MCP de anúncios diretamente.

## Como é imposta

`apps/alfred/src/executors/` e `connectors/` (M3 em diante); `tools.lock.json` da Meta (M6).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
