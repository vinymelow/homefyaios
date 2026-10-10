# ADR-005 — Fila e agendamento

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

pg-boss 10 no mesmo Postgres.

## Por quê

Transação única entre gravar evento e enfileirar; nada de Redis na V1.

## Alternativas rejeitadas

BullMQ + Redis.

## Como é imposta

Despachante do Ledger (T-004). **Revisão:** a linha 10 entrou em manutenção (`maint-v10`) e a 12 é a ativa; a escolha da linha é tratada na ADR-031, e o código usa um adaptador fino (`JobQueue`).

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
