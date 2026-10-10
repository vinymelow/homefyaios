# Do envio do produto à página publicada — 11 passos, 5 participantes

> **Reconstrução.** O diagrama original se perdeu na exportação (`docs/IMPLEMENTATION.md` §14.1). Os 11 passos abaixo foram remontados a partir das âncoras que o texto preserva — o Auditor é o **passo 5**, a política atua nos **passos 7 e 9**, a reavaliação está no **passo 9** e a publicação fecha no **passo 11** — e dos detalhes de §5.2, §7.1 (playbook `PLB-SALES-001`) e §9.4. Se o original reaparecer, ele vale mais.

O único caminho até a loja passa pelo Auditor (passo 5) e pela política (passos 7 e 9). A reavaliação do passo 9 existe porque entre o pedido e a sua resposta podem passar horas, e o estoque ou os tetos podem ter mudado. **Sem resposta no prazo, o cartão expira e nada é publicado.**

```mermaid
sequenceDiagram
  autonumber
  actor V as Você<br/>(Jarvis · WhatsApp)
  participant AL as Alfred<br/>(api + orquestrador)
  participant AG as Agentes<br/>A1 a A5
  participant PO as Motor de políticas<br/>(E3)
  participant EX as Executor X1<br/>→ Shopify

  V->>AL: envia o produto (URL, fornecedor, custo)
  Note over AL: grava product.submitted no Ledger<br/>e inicia PLB-SALES-001 (SUBMITTED → INTAKE)
  AL->>AG: A1 intel_brief, depois A2 evidence_pack
  AG-->>AL: artefatos + fatos classificados (FACT · INFERENCE · CLAIM · UNVERIFIED)
  AL->>AG: A3 copy (cada frase cita um fact_id), depois A4 html
  AG-->>AL: copy.json e fragmento descriptionHtml
  AL->>AG: A5 Auditor, em contexto separado
  AG-->>AL: PASS · REWORK (volta a COPY, no máx. 2×) · BLOCK (vai para você)
  Note over AL: PASS cria a proposta shopify.publish_page (STAGED)
  AL->>PO: avalia(proposta, fatos do momento)
  PO-->>AL: ALLOW ou REQUIRE_APPROVAL (nível L1: você aprova)
  AL->>V: cartão de decisão com prazo<br/>"sem resposta, nada acontece"
  V->>AL: 1 Aprovar (ou 2 Rejeitar · 3 Adiar 4 h)
  AL->>PO: REAVALIA com fatos frescos<br/>(estoque, tetos, kill switch)
  PO-->>AL: ainda ALLOW — ou aprovação anulada com o motivo
  AL->>EX: proposta aprovada (único acesso à escrita)
  Note over EX: snapshot do produto → productUpdate<br/>→ relê a Shopify e confere → grava rollback
  EX-->>AL: action.succeeded
  Note over AL: page.published → PUBLISHED → CREATIVE_BRIEF<br/>o fluxo segue para o A6, sem nova ação sua
```

Cada seta é um evento no Ledger; "avançar" é `advance(runId)`, idempotente e travado por linha. Ver §7 da Especificação.
