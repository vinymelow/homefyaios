# ADR-028 — Motores determinísticos (E1, E2 e E3) no alfred-api

- **Status:** Proposta
- **Origem:** `docs/RECONCILIATION.md` C-10
- **Data:** 2026-10-10

## Contexto

A Especificação §4.2 coloca os motores E1 a E3 no `alfred-agents`, que lê conteúdo não confiável. Mas a matriz de papéis (§5.6) impede esse processo de ler `limits` e `autonomy_levels` (e de tocar `approvals` e `actions`), e nenhum papel recebe `INSERT` em `policy_decisions`. Os motores precisam desses dados: o E2 calcula o envelope de verba a partir dos tetos, o E1 aplica regras de mídia sobre eles e o E3 decide com base nos níveis de autonomia.

## Decisão

Proposta: **os três motores determinísticos (E1, E2 e E3) rodam no `alfred-api`**, o plano de controle sem LLM, que já grava aprovações e o kill switch. O `alfred-agents` roda só agentes com LLM e fica sem nenhum parâmetro financeiro: o A7 lê o envelope de verba como dado já calculado (`get_margin_envelope`), não os tetos. O `api_rw` recebe `INSERT` em `policy_decisions` e pode emitir eventos como `engine:E1`, `engine:E2` e `engine:E3`; o `agents_rw` só emite `agent:A0` a `agent:A9`.

## Consequências

Mantém o princípio 2 (quem lê conteúdo não confiável não decide, nem sequer enxerga, dinheiro). O `agents_rw` ganha `SELECT` apenas no `killswitch`, porque todo worker precisa ler o nível antes de cada tarefa (INV-014). A decisão final é do dono e é tomada no M2, antes do T-212; até lá o M0 já concede ao `api_rw` o que a proposta precisa, sem custo se a decisão for outra.
