# ADR-007 — Agentes

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

`@anthropic-ai/claude-agent-sdk` (TypeScript), uma execução `query()` por tarefa.

## Por quê

Subagentes, saída estruturada, orçamento por execução, hooks.

## Alternativas rejeitadas

LangGraph, CrewAI.

## Como é imposta

`apps/alfred/src/agents/runtime.ts` (M2, T-203), com `env` explícito e sem variável `*_WRITE` (INV-001). Ver ADR-029.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
