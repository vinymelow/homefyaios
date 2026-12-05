# ADR-070 — Pós-venda: as lacunas que faltam e o que fazer com pacotes de skills de fora

- **Status:** Proposta
- **Origem:** pedido do dono em 05/12/2026: aproveitar o pacote `branded-dropshipping/skills` ("pensou basicamente como eu") para o que ainda não implementamos. No mesmo dia o dono pediu e depois dispensou o `claude-ads` v3 e o `agent-reach`. Escolha dele para este pacote: **só o roteiro** (não instalar; registrar as lacunas e propor o marco, com skills nossas).
- **Data:** 2026-12-05

## Contexto

O pacote (lido no commit `ba641ba`, 15 skills, só texto) cobre o ciclo inteiro de uma loja de dropshipping. Comparado com o que já existe aqui:

| Skill do pacote | O que temos | Situação |
| --- | --- | --- |
| winning-product-research | A11 (`wh-product-hunting`, `wh-candidate-validation`, `evidence-gate-scoring`), A1 | Coberto |
| reverse-engineer-any-store | A2 (`competitor-pdp-teardown`, `ad-library-mining`) | Coberto |
| reddit-customer-research | A2 (`review-mining`: reviews, perguntas e comentários) | Parcial: o Reddit não é fonte |
| clone-any-store | `clone-page-to-theme` (modo manual) | Coberto (o deles monta um site Whop, não Shopify) |
| increase-average-order-value | A3 (`offer-builder`: quantidade e kits) | Parcial: oferta depois da compra e conta por visitante |
| abandoned-cart-recovery | A9 (`retention-flow-emails`) | Coberto (falta medir o que o fluxo acrescenta) |
| ai-ad-factory, ai-ugc-factory, viral-hook-formats | A6 (`concept-matrix`, `ugc-script`, `hook-library`, `ai-ugc-disclosure`), A5 | Coberto |
| ad-campaign-scaling | A7, A8, E1 e E2 (`budget-envelope`, `meta-test-structure`, `ads-*`) | Coberto |
| **sourcing-and-fulfillment** | Só `landed-cost` e o X4 do M8 (três exceções de pedido) | **Lacuna** |
| **support-automation** | Só `delay-notice` | **Lacuna** |
| **chargeback-fighter** | Nada | **Lacuna** |
| **checkout-debug** | Nada (`funnel-diagnosis` só aponta a etapa) | **Lacuna** |
| payment-network | Nada | Fora: a loja usa a Shopify; o skill manda preferir a Whop |

Três fatos sobre o pacote decidem o que se pode fazer com ele:

1. **A licença não é aberta** ("Limited Use License 1.0"): permite instalar e usar sem alterar no próprio negócio. Proíbe modificar, traduzir, adaptar e redistribuir. O que fizemos com o claude-ads v2 (MIT, ADR-038: reescrever para as regras da casa) aqui não é permitido. A licença não reclama ideias, métodos nem fatos.
2. **É financiado por indicação da Whop:** 12 das 15 skills citam a Whop e carregam um código de indicação.
3. **Não conhece as nossas regras:** nada nele fala de proposta, política e executor (INV-001, INV-002), de Ledger (INV-009) ou de rascunho pausado (INV-006).

## Decisão

1. **Nada do pacote entra no repositório**, nem como cópia. As skills dos agentes continuam sendo só as nossas.
2. **As quatro lacunas viram trabalho nosso, escrito do zero**, a partir do Blueprint (X4, M8) e das regras da casa, não do texto do pacote:
   - **Fornecedor e entrega:** pedido de cotação, comparação de amostras, conferência de estoque e despacho, rastreio parado. Estende o X4 do M8 (hoje três exceções).
   - **Atendimento:** rascunho de resposta para "onde está meu pedido", devolução, cancelamento e reembolso, pela política da loja. O agente só rascunha; o envio e qualquer dinheiro passam pela política e por um executor. Reembolso automático continua fora (ROADMAP §5).
   - **Contestação de pagamento:** montar o dossiê de resposta (alegação, prova, linha do tempo do dinheiro) com os registros do Ledger e da Shopify. O dono envia.
   - **Defeito de checkout:** reproduzir o caminho do clique do anúncio até o pedido e achar onde diverge (variante, desconto, frete, carteira no celular). Só leitura; a correção é proposta.
3. **Onde entra:** como extensão do **M8** (Operações), detalhada quando o M7 for aceito em falso (regra de um marco por vez). Nenhum ticket começa antes.
4. **As lacunas parciais** (oferta depois da compra, Reddit como fonte, o que o fluxo de carrinho acrescenta) ficam anotadas para os agentes donos (A3, A2, A9) e entram pelo caminho normal de lição ou ADR.
5. **Regra para pacotes de skills de fora, daqui em diante:** antes de instalar, ler a licença, quem financia, o que pede de credencial e de rede, e a sobreposição com o que existe. Só entra por ADR. Avaliados e não instalados em 05/12/2026:
   - `AgriciDaniel/claude-ads` v3 (MIT): é a versão nova do que a ADR-038 já adaptou; traz um motor de contas em Python que concorre com o motor de margem (INV-010). Dispensado pelo dono.
   - `Panniantong/agent-reach` (MIT): instala um zip `latest` sem versão fixa (INV-007), entrega conteúdo raspado direto ao agente (INV-004) e copia a sessão do navegador do dono para um processo dirigido por LLM (INV-001). Dispensado pelo dono.
   - `branded-dropshipping/skills`: esta ADR.

## O que NÃO está decidido

- Se o atendimento e a contestação são agentes novos ou skills de um agente que já existe. Decide-se na ADR de desenho do M8.
- Qual helpdesk e qual app de fulfillment (pendência P4 do dono).
- Se o dono quiser usar o pacote sem alterar, em modo manual e fora dos agentes do Alfred, a licença permite. Isso é outra decisão.

## Reversão

Só documentos: `git revert`. Nada foi instalado, nenhum código mudou.
