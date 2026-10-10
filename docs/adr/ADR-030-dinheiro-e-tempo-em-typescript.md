# ADR-030 — Dinheiro e tempo em TypeScript

- **Status:** Aceita
- **Origem:** `docs/IMPLEMENTATION.md` §2 (convenções) e §5
- **Data:** 2026-10-10

## Contexto

A Especificação manda dinheiro em `bigint` de centavos de USD, custo de IA em micro-dólares e tempo em `timestamptz` UTC. Em TypeScript, `bigint` não serializa em JSON, e `float` é proibido para dinheiro.

## Decisão

No banco: `bigint`. Em TypeScript e na API: inteiros seguros (`Number.isSafeInteger`) com tipos de marca `Cents` e `MicroUsd`, para o compilador impedir a mistura. Frações vêm de pontos-base (inteiros) com arredondamento explícito; a conversão de micro-dólares para centavos exige o modo (`floor`, `ceil`, `half_up`). Fusos: `TZ_STORE=America/Denver` define o "dia" de vendas e métricas; `TZ_OPERATOR=Europe/Lisbon` define horários humanos; conversões só na borda.

## Consequências

O limite de 2^53 centavos (cerca de US$ 90 trilhões) está muito acima de qualquer valor real. `@homefy/core` tem 100% de ramificações cobertas em dinheiro e tempo (T-002).
