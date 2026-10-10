# ADR-028 — Motor de políticas (E3) no alfred-api

- **Status:** Proposta
- **Origem:** `docs/RECONCILIATION.md` C-10
- **Data:** 2026-10-10

## Contexto

A Especificação §4.2 coloca os motores E1 a E3 no `alfred-agents`, que lê conteúdo não confiável. Mas a matriz de papéis (§5.6) impede esse processo de ler `limits`, `autonomy_levels` e `killswitch`, e nenhum papel recebe `INSERT` em `policy_decisions`.

## Decisão

Proposta: o **E3 roda no `alfred-api`**, o plano de controle sem LLM, que já grava aprovações e o kill switch. E1 e E2 (determinísticos, só propõem) ficam no `alfred-agents`. O `api_rw` recebe `INSERT` em `policy_decisions`.

## Consequências

Mantém o princípio 2 (quem lê conteúdo não confiável não decide dinheiro). A decisão final é do dono e é tomada no M2, antes do T-212; até lá o M0 já concede ao `api_rw` o que a proposta precisa, sem custo se a decisão for outra.
