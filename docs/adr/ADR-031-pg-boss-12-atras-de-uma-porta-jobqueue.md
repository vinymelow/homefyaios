# ADR-031 — pg-boss 12 atrás de uma porta JobQueue

- **Status:** Proposta
- **Origem:** ADR-005; verificação durante o T-004
- **Data:** 2026-10-10

## Contexto

A ADR-005 trava o pg-boss na linha 10. Em 10/10/2026 a linha 10 está em manutenção (dist-tag `maint-v10`, última 10.4.2) e a linha ativa é a 12 (12.37.1, requer Node ≥ 22.12). Para tudo o que a Alfred usa, as duas linhas têm o mesmo contrato, conferido nos tipos de ambas: enfileirar **dentro da transação de quem chama** (`send(nome, dados, { db })` com um executor de SQL próprio), `singletonKey` e `createQueue`.

## Decisão

O código da Alfred fala com uma porta fina, `JobQueue` (`apps/alfred/src/lib/queue.ts`), e o adaptador usa o **pg-boss 12**. Trocar de linha é trocar o adaptador e a versão fixada, sem tocar no despachante nem nos consumidores. A ADR-005 permanece como está até o dono decidir.

## Consequências

- Começar na linha ativa evita dívida de atualização desde o primeiro dia.
- A criação de filas é DDL (cada fila é uma partição): roda como administrador, junto com as migrações (`installQueueSchema`); os processos só usam filas já criadas, e o despachante falha cedo, com mensagem clara, se uma assinatura aponta para fila inexistente.
- Se o dono preferir a linha 10, o adaptador troca de versão e os testes do despachante (que usam o pg-boss real) provam que nada mais muda.
