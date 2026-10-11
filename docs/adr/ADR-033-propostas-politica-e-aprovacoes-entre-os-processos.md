# ADR-033 — Propostas, política e aprovações entre os processos

- **Status:** Proposta
- **Origem:** `docs/RECONCILIATION.md` C-16; ADR-028 e ADR-032
- **Data:** 2026-10-10

## Contexto

O playbook (Especificação §7.1) tem passos `proposal`, a política decide (§9) e a aprovação reavalia (§9.4). O texto não diz **qual processo** cria a proposta que o orquestrador pede, nem qual a avalia. As regras já travadas no banco e no catálogo de eventos deixam poucas saídas:

- o orquestrador roda no `alfred-scheduler` (ADR-032), e o `scheduler_rw` só emite eventos como `system`;
- `proposals.proposed_by` aceita `agent:A#`, `engine:E#` e `operator`, e o gatilho de inserção só deixa o papel declarar uma origem compatível (um agente não se passa por motor);
- `policy.decided` tem como emissor `engine:E3`, que só o `api_rw` pode usar (ADR-028), e o `api_rw` já tem `INSERT` em `policy_decisions` e `approvals`;
- o `agents_rw` insere propostas, mas nunca as avalia nem as altera.

## Decisão

Proposta, em quatro partes:

1. **Quem propõe.** O orquestrador (determinístico, sem LLM e sem token externo) cria a proposta de um passo `proposal` com `proposed_by = 'system'` e emite `proposal.created` como `system`. É a única origem nova: a migração `0008` acrescenta `system` ao padrão de `proposed_by`, e só `scheduler_rw` consegue declará-la (os papéis `agents_rw` e `api_rw` continuam presos às origens deles).
2. **Quem avalia.** O E3 roda no `alfred-api` (ADR-028). O despachante roteia `proposal.created` para a fila `policy.evaluate`, e um worker no processo da API (nascido de `defineWorker`, INV-014) chama a função pura `evaluate()` de `@homefy/policy`, grava `policy_decisions` com os fatos exatos usados, move o status da proposta e, se a decisão for `REQUIRE_APPROVAL`, cria o cartão (`approvals`). Tudo numa transação, com `policy.decided` (`engine:E3`) e `approval.requested` (`system`).
3. **Quem decide e reavalia.** O dono decide pelo Jarvis (`POST /api/approvals/:code/decision`). A rota registra a decisão, **roda a política de novo com fatos frescos** e só então a proposta vira `approved`; se a política agora nega, a aprovação é anulada com o motivo (§9.4). Passkey recente quando `money_at_risk_cents` passar de US$ 100.
4. **Prazo.** Um varredor no processo da API expira as propostas que passaram do prazo (`approval.expired`, a proposta vira `expired` e **nada acontece**, INV-011).

O orquestrador não escreve em `policy_decisions`, `approvals` nem muda o status da proposta; reage a `policy.decided`, `approval.decided` e `approval.expired` (assinaturas do despachante) para andar com o passo. Executar a proposta liberada é do `alfred-executor` (M3), que só age pelo `mark_proposal()`.

Privilégios que a decisão pede (`packages/db/src/roles/matrix.ts`): `scheduler_rw` ganha `INSERT` em `proposals`, `workflow_runs`, `workflow_steps` e `playbook_versions`, e `UPDATE` das colunas `stage` e `updated_at` de `products`; `api_rw` e `agents_rw` entram no esquema do pg-boss, porque passam a consumir filas (`policy.evaluate` e `agents.run`).

## Consequências

- Nenhum processo com LLM decide, avalia ou aprova: o `alfred-agents` só insere os produtos do seu trabalho (artefatos, fatos, evidências, tarefas) e propostas dos próprios agentes. O princípio "agentes propõem, o motor decide, executores executam" fica verificável por privilégio de banco.
- A origem `system` é auditável: toda proposta guarda `run_id` (o fluxo que a pediu), e `rationale` diz o passo do playbook.
- Se o dono preferir avaliar no `alfred-scheduler`, muda a fiação (o worker `policy.evaluate` muda de processo, o emissor de `policy.decided` e as concessões de `policy_decisions` e `approvals` acompanham); `evaluate()` e os testes não mudam. A reavaliação na decisão do dono continuaria no API, onde a pessoa espera a resposta.
- A API deixa de ser só HTTP: ela também consome uma fila. Em compensação ganha `assertQueues` no boot, como o scheduler.

## Notas de implementação (M2-g)

O que ficou no código e que a decisão acima deixa em aberto (cada ponto tem a linha correspondente em `docs/RECONCILIATION.md`):

- **O E3 é uma classe, não uma função solta.** `PolicyEngine` (`apps/alfred/src/policy/engine.ts`) tem três entradas: `evaluateProposal` (a proposta chegou), `decide` (o dono respondeu) e `expireDue` (o prazo passou). Todas rodam numa transação com a linha da proposta travada, e os eventos saem na mesma transação (INV-009). A fila `policy.evaluate` é consumida por um worker de `defineWorker` na API; a varredura de prazos é um temporizador do mesmo processo (`PolicySweeper`).
- **Quem monta o retrato dos fatos é um adaptador** (`policy/facts.ts`), nunca a função pura. Fato que não se consegue provar fica ausente e a condição não vale (G-50). O mesmo adaptador roda de novo na aprovação: é a "reavaliação com fatos frescos" do §9.4.
- **A reavaliação tem regra escrita** (G-47): `judgeApproval`, pura, em `@homefy/policy`. Para isso a política passou a avaliar as condições também quando o nível já exige aprovação (G-49), e a decisão grava o porquê e as condições que falharam (migração `0009`, G-46).
- **Anular uma aprovação não esconde que o dono aprovou.** A aprovação fica registrada, a proposta vira `denied` e o Ledger tem os dois fatos (`approval.decided` e `policy.decided`). O `mark_proposal` já recusa qualquer proposta com decisão DENY, então o executor do M3 não executa uma aprovação anulada, ainda que o status fosse lido errado.
- **Privilégios.** Nada mudou na matriz de papéis além do que o ADR já pedia: o `api_rw` escreve `policy_decisions` e `approvals` e muda o status da proposta (`UPDATE(status, expires_at)`); o `scheduler_rw` e o `agents_rw` continuam sem tocar nelas. A API passou a consumir uma fila, então `api_rw` entra no esquema do pg-boss, e o boot confere (`assertQueues`) que `policy.evaluate` existe.
- **Parâmetros em configuração, não em código:** `APPROVAL_DEFER_HOURS`, `APPROVAL_STRONG_ABOVE_CENTS`, `POLICY_SWEEP_SECONDS` (API) e `PROPOSAL_TTL_HOURS` (scheduler). O que cada regra pede (prazo, `max_defers`, canal) vem do YAML da regra.
- **O que segue sem prova até o M3:** a execução da proposta aprovada (o executor e o `mark_proposal` já estão prontos no banco; o laço do executor é o T-301) e o canal WhatsApp do cartão (M4). Antes disso uma proposta aprovada espera até o prazo e vence, e nada é publicado.
