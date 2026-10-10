# ADR-023 — Elenco de agentes A0 a A9

- **Status:** Aceita
- **Origem:** `docs/RECONCILIATION.md` C-01
- **Data:** 2026-10-10

## Contexto

A Especificação (§4.2, §4.3, §6.2, §8.2) descreve os agentes A1 a A8. O Manual dos Agentes, escrito depois e declarando que completa os outros documentos, define dez: o A0 Alfred (conversacional) e o A9 Redator de Retenção (e-mail e SMS).

## Decisão

O elenco é **A0 a A9**. O A0 é um agente conversacional que só entra para texto livre (o interpretador de comandos determinístico roda primeiro). O A9 escreve rascunhos de Klaviyo; o X3 cria o rascunho e nada é enviado sem a política.

## Consequências

A expressão regular do ator vira `agent:A[0-9]`; as variáveis passam a ser `AGENT_MODEL_A0…A9`; o contrato `RetentionDraft` entra com o A9 (M7) e o A0 entra no runtime no M4. A Especificação §4.2, §4.3 e §6.2 é atualizada quando o código tocar esses nomes.
