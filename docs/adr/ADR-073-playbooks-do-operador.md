# ADR-073 — Playbooks do operador: uma formação para os 12 agentes e um conjunto único de números de anúncio

- **Status:** Proposta
- **Origem:** pedido do dono em 16/12/2026: auditar o projeto como operador de dropshipping, alimentar cada agente com playbooks especializados e dar regras ao agente de Meta Ads (métricas, tetos diários, escala).
- **Data:** 2026-12-16

## Contexto

A auditoria (`docs/auditoria/2026-12-16-auditoria-operador.md`) mediu, em leitura: os produtos com página não fecham a meta de margem a uma unidade; a conta da Meta não tem pixel nem histórico e está em euro; os números de teste, corte e escala divergem entre `limits.yaml`, `research.yaml`, `POL-BUDGET-001` e as respostas do dono no D-18 §9 (C-33); a tabela `limits` começa vazia; o conhecimento sazonal vence em 31/12/2026.

O dono respondeu em 16/12/2026 (Q-40): o custo na Shopify já inclui o frete; teste conservador de US$ 30 por dia por 5 dias; a conta de anúncio fica em euro; formação para os 12 agentes.

## Decisão proposta

1. A formação `docs/formacoes/2026-12-16-playbooks-do-operador.md` é a fonte. Ela não muda nenhum prompt por si (regra de `docs/formacoes/README.md`).
2. Os números de anúncio passam a ter **uma** origem: a tabela `limits`, gravada pelo dono com a passkey. O conjunto proposto está na formação (A7) e na auditoria §4. `knowledge/ops/limits.yaml` e `ops/research.yaml` são alinhados a ele no mesmo passo, para o texto que o A7 cita não contradizer o Painel.
3. A destilação entra por agente, na ordem do caminho da venda (A11, A1, A3, A7, A8; depois A6, A4, A5, A0, A9, A2, A10), cada uma com caso de avaliação e `prompts.lock.json` regravado.
4. O que é conferível vira código com teste, em tickets próprios: os freios de perda por produto e por semana (chaves novas em `limits`), a varredura semanal do catálogo, o calendário de 2027.

## Consequências

- Nenhum prompt, política, playbook YAML ou parâmetro muda com esta ADR em "Proposta". O hash dos 12 agentes fica como está.
- Só A2, A4, A5 e A11 têm pasta de avaliação; a destilação dos outros oito pede casos novos antes de regravar o lock.
- A conta em euro obriga `ads.fx.eur_usd_milli` definido pelo dono; sem a taxa a coleta de métricas não converte (INV-011).

## Alternativas descartadas

- **Editar as 12 fichas agora:** mudaria 12 hashes sem avaliação e poria em prompt números que o dono ainda não gravou.
- **Pôr os números no prompt do A7:** contraria "parâmetros vivem no banco ou em configuração" (CLAUDE.md).

## Risco e reversão

Só documentação. Reversão: `git revert`.
