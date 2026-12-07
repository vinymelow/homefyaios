# Back in stock · IDs no Klaviyo (criado a 04/12/2026, conta TJT57f "Homefy")

Estado: **rascunho** (draft). Pôr live é do Vinycius. Hoje quase não dispara: 309 de 311 variantes continuam a vender sem stock e não há formulário BIS (ver plano.md).

| Objeto | ID |
|---|---|
| Flow "[RASCUNHO Claude] Back in stock" | `WRa4Qm` (https://www.klaviyo.com/flow/WRa4Qm/edit) |
| Gatilho | métrica Klaviyo "Subscribed to Back in Stock" `S8iWjU` |
| Ação 1: Back in stock delay | `127637724` |
| Ação 2: email BIS01 (mensagem `QQRmGh`, template do flow `SDhfcL`) | `127637725` |
| Template de origem (rascunho) | `ViBWn4` |

- Filtro do flow: só fora do segmento X02 `UHNUk4` (o Klaviyo recomenda não filtrar este flow; sem filtro de consentimento).
- Reentrada: sem limite (cada pedido de aviso gera um envio).
- Remetente e reply-to: send.homefy@gmail.com, nome "Homefy". Assunto "Good news, it's back", preview "The item you asked about is available again." Smart sending **desligado** (exigência BIS). UTMs desligados.
- Conteúdo via catálogo Shopify (`{% catalog event.VariantId integration='shopify' %}`): foto, nome, preço, link da variante.
- Tags: `obj-conversao`, `oferta-sem-desconto`, `cat-mix`, `fase-teste`.
- Relido a 04/12/2026 (P4): gatilho, filtro, espera BIS, assunto, preview e HTML do template do flow iguais a bis01.html; 4 tags presentes.
