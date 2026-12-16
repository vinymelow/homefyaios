# Formações dos agentes

Os documentos de formação que o dono envia, guardados como vieram. São a **fonte** das mudanças nos agentes; a decisão de como cada
ponto entrou (e o que foi adaptado às regras da casa) fica na ADR e na `RECONCILIATION.md` citadas.

| Documento | Agente | Enviado em | Onde a decisão está |
| --- | --- | --- | --- |
| [Research — garimpo com Winning Hunter](2026-11-06-research-garimpo-com-winning-hunter.md) | A11 Research | 06/11/2026 (pacote) e 15/11/2026 (este texto) | ADR-057; G-197, G-218 |
| [A4 — página de produto que converte](2026-11-15-a4-pagina-de-produto-que-converte.md) | A4 (e A3, A5) | 15/11/2026 | ADR-060; G-217 |
| [Playbooks do operador](2026-12-16-playbooks-do-operador.md) | A0 a A11 | 16/12/2026 (escrita pelo agente de código a pedido do dono, a partir da auditoria) | ADR-073 (Proposta); C-33, C-34, Q-40 |

Regra: o documento não vira regra sozinho. O que ele pede entra na ficha (`.claude/agents/`), nas skills, em `knowledge/` e, quando é
conferível, no código, com teste. Onde ele colide com uma regra da casa, a colisão é registrada e a regra mais segura vale até o dono decidir.
